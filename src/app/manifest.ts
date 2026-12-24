import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Switchboard",
    short_name: "Switchboard",
    description:
      "Your day, planned from your calendar, tasks, and history, with fast food logging.",
    start_url: "/today",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#F3F5F8",
    theme_color: "#0033A0",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Long-press the app icon (Android and desktop) to jump straight in.
    shortcuts: [
      { name: "Log Food", short_name: "Food", url: "/food" },
      { name: "Tasks", url: "/tasks" },
    ],
  };
}
