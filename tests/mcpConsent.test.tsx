import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StrictMode } from "react";
import { McpConsent } from "../src/McpConsent";

test.each([
  ["Tillåt läsning och backup", "approveAuthorization"],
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
    const client = { auth: { oauth } } as unknown as SupabaseClient;
    render(
      <StrictMode>
        <McpConsent client={client} authorizationId="request-1" />
      </StrictMode>,
    );
    expect(await screen.findByText("Pi")).toBeVisible();
    expect(oauth.getAuthorizationDetails).toHaveBeenCalledTimes(1);
    expect(oauth.approveAuthorization).not.toHaveBeenCalled();
    expect(oauth.denyAuthorization).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(oauth[method]).toHaveBeenCalledWith("request-1", {
      skipBrowserRedirect: true,
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Det gick inte att slutföra begäran",
    );
  },
);
