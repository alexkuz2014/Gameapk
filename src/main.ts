import "./styles.css";
import { App } from "./ui/app";
import { unlockAudioOnFirstGesture } from "./audio";

const root = document.getElementById("screen");
if (!root) throw new Error("missing #screen");

const app = new App(root);
app.show("title");
unlockAudioOnFirstGesture();

// Handy for scripted screenshots and for poking at a run in the console.
(window as unknown as { lastward: App }).lastward = app;
