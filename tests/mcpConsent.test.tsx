import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StrictMode } from "react";
import { McpConsent } from "../src/McpConsent";

test.each([
  ["Tillåt läsning och backup", "approveAuthorization"],
  ["Tillåt läsning och skrivning", "approveAuthorization"],
  ["Neka", "denyAuthorization"],
] as const)(
  "requests consent only on an explicit %s decision",
  async (label, method) => {
    const oauth = {
      getAuthorizationDetails: jest.fn(async () => ({
        data: {
          authorization_id: "request-1",
          client: { name: "Pi" },
          user: { email: "test@example.com" },
          scope: "email",
          redirect_uri: "http://127.0.0.1:8765/callback",
        },
      })),
      approveAuthorization: jest.fn(async () => ({
        data: { redirect_url: "javascript:void(0)" },
      })),
      denyAuthorization: jest.fn(async () => ({
        data: { redirect_url: "javascript:void(0)" },
      })),
    };
    const rpc = jest.fn(async () => ({ error: null }));
    const client = { auth: { oauth }, rpc } as unknown as SupabaseClient;
    render(
      <StrictMode>
        <McpConsent client={client} authorizationId="request-1" />
      </StrictMode>,
    );
    expect(await screen.findByText("Pi")).toBeVisible();
    expect(oauth.getAuthorizationDetails).toHaveBeenCalledTimes(1);
    expect(oauth.approveAuthorization).not.toHaveBeenCalled();
    expect(oauth.denyAuthorization).not.toHaveBeenCalled();
    const write = label === "Tillåt läsning och skrivning";
    if (write)
      fireEvent.click(screen.getByRole("radio", { name: "Läsa och skriva" }));
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Det gick inte att slutföra begäran",
    );
    if (method === "approveAuthorization") {
      expect(rpc).toHaveBeenCalledWith("coltivare_mcp_choose_access", {
        request_id: "request-1",
        allow_write: write,
      });
    } else expect(rpc).not.toHaveBeenCalled();
    expect(oauth[method]).toHaveBeenCalledWith("request-1", {
      skipBrowserRedirect: true,
    });
  },
);

test("refuses to load or approve consent when embedded in a frame", () => {
  const oauth = {
    getAuthorizationDetails: jest.fn(),
    approveAuthorization: jest.fn(),
    denyAuthorization: jest.fn(),
  };
  const rpc = jest.fn();
  const client = { auth: { oauth }, rpc } as unknown as SupabaseClient;
  const topSpy = jest
    .spyOn(window, "top", "get")
    .mockReturnValue({} as Window);
  try {
    render(<McpConsent client={client} authorizationId="request-1" />);
    expect(screen.getByRole("alert")).toHaveTextContent("inbäddad ram");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(oauth.getAuthorizationDetails).not.toHaveBeenCalled();
    expect(oauth.approveAuthorization).not.toHaveBeenCalled();
    expect(oauth.denyAuthorization).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  } finally {
    topSpy.mockRestore();
  }
});
