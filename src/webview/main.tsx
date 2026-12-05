import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "@/components/app";
import { bridge } from "@/lib/bridge";
import { handleHostMessage } from "@/lib/store";

import "./index.css";

bridge.listen(handleHostMessage);
bridge.post({ type: "ready" });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
