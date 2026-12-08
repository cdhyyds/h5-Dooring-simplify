import React from "react";
import WorksList from "./pages/WorksList";
import Studio from "./pages/Studio";
import Preview from "./pages/Preview";
import AssetsManager from "./pages/AssetsManager";

export type Route =
  | { name: "works" }
  | { name: "studio"; id: string; page?: number }
  | { name: "preview"; id: string }
  | { name: "assets" };

function parseHash(): Route {
  const h = (window.location.hash || "").replace(/^#/, "");
  const parts = h.split("/").filter(Boolean); // ["studio","id","3"]
  if (parts[0] === "assets") return { name: "assets" };
  if (parts[0] === "studio" && parts[1]) {
    const p = parts[2] ? Number(parts[2]) : NaN;
    return {
      name: "studio",
      id: decodeURIComponent(parts[1]),
      page: Number.isFinite(p) && p > 0 ? Math.floor(p) - 1 : undefined,
    };
  }
  if (parts[0] === "preview" && parts[1]) return { name: "preview", id: decodeURIComponent(parts[1]) };
  return { name: "works" };
}

export function navigate(path: string) {
  window.location.hash = path;
}

export default function App() {
  const [route, setRoute] = React.useState<Route>(parseHash);
  React.useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (route.name === "studio") return <Studio id={route.id} page={route.page} />;
  if (route.name === "preview") return <Preview id={route.id} />;
  if (route.name === "assets") return <AssetsManager />;
  return <WorksList />;
}
