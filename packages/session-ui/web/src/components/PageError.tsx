// Copied from cognitune 0.7.3, web/src/main.tsx (PageError). Changed: the error goes to the browser
// console, not to the server log; cognitune's lib/report.ts posts to /api/client-error, a route
// session-ui does not have.
import { useEffect } from "react";
import { isRouteErrorResponse, useRouteError } from "react-router-dom";
import { Button, Empty } from "./ui";

/** A page that threw while drawing: say so, log it, and offer a reload. */
export function PageError() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : error instanceof Error ? error.message : String(error);
  useEffect(() => console.error("session-ui: page error", error), [error]);
  return (
    <Empty title="This page broke" action={<Button onClick={() => location.reload()}>Reload</Button>}>
      <span className="break-words font-mono text-xs">{message}</span>
      <br />
      The full error is in the browser console.
    </Empty>
  );
}
