import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./ui-tokens.css";
import "./styles.css";
import "./app-inline-styles.css";
import "leaflet/dist/leaflet.css";

// Service Worker nur für die Web-/Handy-Version: macht die App offline startbar.
// In Electron (file:// bzw. window.electron) und im Dev-Server wird er nicht registriert.
if (
  import.meta.env.PROD
  && "serviceWorker" in navigator
  && /^https?:$/.test(window.location.protocol)
  && !window.electron
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      console.warn("Service Worker konnte nicht registriert werden:", error);
    });
  });
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);