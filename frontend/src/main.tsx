import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import App from "./App";
import { ToastProvider } from "./components/ui";
import "./styles.css";

// Brief Desk: a separate page at /desk with its own sign-in and data. Loaded only when visited.
const DeskApp = lazy(() => import("./desk/DeskApp"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "")}>
      <ToastProvider>
        <Routes>
          <Route path="/desk/*" element={<Suspense fallback={null}><DeskApp /></Suspense>} />
          <Route path="*" element={<App />} />
        </Routes>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
