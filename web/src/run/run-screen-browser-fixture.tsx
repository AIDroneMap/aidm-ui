import { createRoot } from "react-dom/client";
import { App } from "../App.tsx";
// The real styles, so the checks of both themes see the colours the operator sees.
import "../styles.css";

createRoot(document.getElementById("root")!).render(<App />);
