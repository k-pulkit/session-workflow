// @vitest-environment jsdom
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeAll, expect, it } from "vitest";
import { routes } from "@/routes";
import { mount, serveFrom, stubBrowser, waitFor } from "./dom";

beforeAll(stubBrowser);

it("Settings sets the theme and the reading size, and keeps them in localStorage", async () => {
  serveFrom();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const m = await mount(<QueryClientProvider client={qc}><RouterProvider router={createMemoryRouter(routes, { initialEntries: ["/settings"] })} /></QueryClientProvider>);
  await waitFor(() => m.el.querySelector("[data-testid=reading-sample]"), "the Settings page");
  const radio = (text: string) => [...m.el.querySelectorAll<HTMLButtonElement>("main [role=radio]")].find((b) => b.textContent === text)!;
  act(() => radio("Dark").click());
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(localStorage.getItem("session-ui.theme")).toBe("dark");
  // The status bar's theme button follows the change made on the page.
  expect(m.el.querySelector("footer")!.textContent).toContain("dark");
  act(() => radio("18 px").click());
  expect(document.documentElement.style.getPropertyValue("--read-size")).toBe("18px");
  expect(localStorage.getItem("session-ui.fs")).toBe("18");
  m.unmount();
});
