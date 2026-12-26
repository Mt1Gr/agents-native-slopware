import { join } from "node:path";
import { SHOTS } from "@earendil-works/pi-roam/v1/testing";

// The SDK captures timed-out waits. Capture failed assertions too, before the page closes.
export async function reportFailure({ browser, server }, error) {
  const path = join(SHOTS, `assertion-${process.pid}-${Date.now()}.png`);
  console.error(error, { browser: browser.errors, server: server.errors });
  try {
    await browser.screenshot(path);
    console.error(`Screenshot: ${path}`);
  } catch (captureError) {
    console.error("Could not capture the failing page", captureError);
  }
  throw error;
}
