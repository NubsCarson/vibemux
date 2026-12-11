import { ManagedRuntime } from "effect";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { machine } from "../gen/app.effect.vibe";
import { App } from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import "./main.css";

const runtime = ManagedRuntime.make(machine());

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Missing #root mount element");
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <App runtime={runtime} />
    </ErrorBoundary>
  </StrictMode>,
);
