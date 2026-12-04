import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

// Doctor sites: start loading the doctor's data now, in parallel with the page's code. The prefetcher imports
// the database client, so it is only loaded on doctor pages instead of being part of every page's entry code.
const path = window.location.pathname;
if (/^\/dr\/[^/]+\/?$/.test(path)) {
  void import("./lib/doctorSite/prefetch").then((m) => m.prefetchForPath(path)).catch(() => undefined);
}
if (path === "/") void import("./pages/LandingPage");

createRoot(document.getElementById("root")!).render(<App />);
