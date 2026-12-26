import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "../src/App";
import { MemoryRepository } from "./memory-repository";
test("the app creates and reloads a garden through an injected adapter without IndexedDB", async () => {
  const repo = new MemoryRepository(),
    client = new QueryClient({
      defaultOptions: {
        queries: { networkMode: "always", retry: false },
        mutations: { networkMode: "always", retry: false },
      },
    });
  const router = createMemoryRouter([
    { path: "*", element: <App repository={repo} /> },
  ]);
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Skapa din första trädgård" }),
  );
  fireEvent.change(screen.getByLabelText("Namn"), {
    target: { value: "Injicerad trädgård" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Spara" }));
  expect(
    await screen.findByRole("heading", {
      name: "Injicerad trädgård",
      level: 1,
    }),
  ).toBeVisible();
  expect((await repo.list()).filter((r) => r.kind === "garden")).toHaveLength(
    1,
  );
  view.unmount();
  client.clear();
});

test("side panels give the garden map full space when collapsed or idle", async () => {
  const repo = new MemoryRepository(),
    client = new QueryClient({
      defaultOptions: {
        queries: { networkMode: "always", retry: false },
        mutations: { networkMode: "always", retry: false },
      },
    });
  const router = createMemoryRouter([
    { path: "*", element: <App repository={repo} /> },
  ]);
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  await screen.findByRole("button", { name: "Skapa din första trädgård" });
  expect(view.container.querySelector(".right-panel")).toBeNull();
  expect(view.container.querySelector(".left-panel")).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Dölj verktygspanel" }));
  expect(view.container.querySelector(".left-panel")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Visa verktygspanel" }));
  expect(view.container.querySelector(".left-panel")).not.toBeNull();

  fireEvent.click(
    screen.getByRole("button", { name: "Skapa din första trädgård" }),
  );
  expect(view.container.querySelector(".right-panel")).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Spara" }));
  await screen.findByRole("heading", { name: "Min trädgård", level: 1 });
  expect(view.container.querySelector(".right-panel")).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Stäng detaljpanel" }));
  expect(view.container.querySelector(".right-panel")).toBeNull();

  view.unmount();
  client.clear();
});

test("planting with a start date requires choosing a journal event type and creates the linked event", async () => {
  class FakePoint {
    constructor(
      public x = 0,
      public y = 0,
    ) {}
    matrixTransform() {
      return this;
    }
  }
  Object.defineProperty(globalThis, "DOMPoint", {
    configurable: true,
    value: FakePoint,
  });
  Object.defineProperty(globalThis, "PointerEvent", {
    configurable: true,
    value: MouseEvent,
  });
  Object.defineProperty(SVGSVGElement.prototype, "getScreenCTM", {
    configurable: true,
    value: () => ({ a: 1, inverse: () => ({}) }),
  });
  Object.defineProperty(SVGSVGElement.prototype, "setPointerCapture", {
    configurable: true,
    value: () => {},
  });

  const repo = new MemoryRepository(),
    client = new QueryClient({
      defaultOptions: {
        queries: { networkMode: "always", retry: false },
        mutations: { networkMode: "always", retry: false },
      },
    });
  const router = createMemoryRouter([
    { path: "*", element: <App repository={repo} /> },
  ]);
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  fireEvent.click(
    await screen.findByRole("button", { name: "Skapa din första trädgård" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Spara" }));
  await screen.findByRole("heading", { name: "Min trädgård", level: 1 });

  fireEvent.click(screen.getByRole("button", { name: "Skapa egen växt" }));
  fireEvent.change(screen.getByLabelText("Namn"), {
    target: { value: "Vitlök" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Spara" }));
  await screen.findByRole("heading", { name: "Vitlök", level: 2 });

  fireEvent.click(screen.getByRole("button", { name: "Plantera" }));
  const plantSelect = screen.getByLabelText("Växt att plantera");
  const garlicOption = Array.from(plantSelect.querySelectorAll("option")).find(
    (option) => option.textContent === "Vitlök",
  );
  expect(garlicOption).toBeTruthy();
  fireEvent.change(plantSelect, { target: { value: garlicOption!.value } });

  const svg = screen.getByRole("application", { name: "Trädgårdskarta" });
  fireEvent.pointerDown(svg, { button: 0, clientX: 2, clientY: 2 });
  fireEvent.pointerUp(svg, { button: 0, clientX: 2, clientY: 2 });

  fireEvent.change(await screen.findByLabelText("Visas från"), {
    target: { value: "2026-12-03" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Spara plantering" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Välj journalhändelse för startdatumet",
  );
  expect((await repo.list()).filter((r) => r.kind === "planting")).toHaveLength(
    0,
  );

  fireEvent.change(screen.getByLabelText("Journalhändelse för startdatum"), {
    target: { value: "Utplantering" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Spara plantering" }));
  await screen.findByRole("heading", { name: "Vitlök", level: 2 });

  const saved = await repo.list();
  const planting = saved.find((r) => r.kind === "planting");
  const events = saved.filter((r) => r.kind === "event");
  expect(planting).toBeTruthy();
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    eventType: "Utplantering",
    date: "2026-12-03",
    targetId: planting!.id,
  });

  view.unmount();
  client.clear();
});

test("seeds page creates, filters and updates seed status", async () => {
  const repo = new MemoryRepository(),
    client = new QueryClient({
      defaultOptions: {
        queries: { networkMode: "always", retry: false },
        mutations: { networkMode: "always", retry: false },
      },
    });
  const router = createMemoryRouter(
    [{ path: "*", element: <App repository={repo} /> }],
    { initialEntries: ["/froer"] },
  );
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  fireEvent.click(await screen.findByRole("button", { name: "Nytt frö" }));
  fireEvent.change(screen.getByLabelText("Växt / namn"), {
    target: { value: "Tomat" },
  });
  fireEvent.change(screen.getByLabelText("Sort"), {
    target: { value: "Vilma" },
  });
  fireEvent.change(screen.getByLabelText("Status"), {
    target: { value: "wish" },
  });
  fireEvent.change(screen.getByLabelText("Förodling"), {
    target: { value: "mar–apr" },
  });
  fireEvent.change(screen.getByLabelText("Utplantering"), {
    target: { value: "maj" },
  });
  fireEvent.change(screen.getByLabelText("Skörd / blomning"), {
    target: { value: "jul–sep" },
  });
  fireEvent.change(screen.getByLabelText("Pris (valfri)"), {
    target: { value: "39" },
  });
  fireEvent.change(screen.getByLabelText("Länk"), {
    target: { value: "https://example.com/tomat-vilma" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Spara" }));

  expect(await screen.findByRole("heading", { name: "Tomat", level: 2 })).toBeVisible();
  expect(screen.getByText("Vilma")).toBeVisible();
  expect(screen.getByText("39 kr")).toBeVisible();
  expect(screen.getByRole("link", { name: "Öppna länk" })).toHaveAttribute(
    "href",
    "https://example.com/tomat-vilma",
  );

  fireEvent.click(screen.getByRole("button", { name: "Markera i lager" }));
  await screen.findByRole("button", { name: "Markera slut" });
  expect(
    (await repo.list()).find((r) => r.kind === "seed"),
  ).toMatchObject({
    name: "Tomat",
    variety: "Vilma",
    seedStatus: "have",
    preSowTime: "mar–apr",
    transplantTime: "maj",
    harvestTime: "jul–sep",
    price: 39,
    link: "https://example.com/tomat-vilma",
  });

  view.unmount();
  client.clear();
});
