import { createFileRoute, redirect } from "@tanstack/react-router";

/** The settings page is public now; old links to /admin land on it. */
export const Route = createFileRoute("/admin")({
  beforeLoad: () => {
    throw redirect({ to: "/settings" });
  },
});
