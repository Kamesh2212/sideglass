// The Electron parts of the capture self-test. The captured screen exists only inside `captureArea`: it is cropped to
// the marker at once and never stored, logged or sent anywhere.
import { BrowserWindow, desktopCapturer, screen } from 'electron';
import { pickMarkerPosition, type Pixels, type Rgb, type SelfTestDeps } from './capture-self-test';

const SIZE = 160;
/** Time for the newly shown marker to reach the screen. */
const PAINT_MS = 200;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function markerPage(colours: readonly Rgb[]): string {
  const squares = colours.map((c) => `<div style="background:rgb(${c.join(',')})"></div>`).join('');
  const style = 'margin:0;height:100vh;overflow:hidden;display:grid;grid-template:1fr 1fr/1fr 1fr';
  return `data:text/html,${encodeURIComponent(`<!doctype html><body style="${style}">${squares}`)}`;
}

async function captureArea(marker: BrowserWindow): Promise<Pixels | null> {
  if (marker.isDestroyed()) return null;
  const bounds = marker.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    },
  });
  const source =
    sources.find((s) => s.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : undefined);
  if (!source || source.thumbnail.isEmpty()) return null;
  const image = source.thumbnail.getSize();
  const ratio = { x: image.width / display.size.width, y: image.height / display.size.height };
  const cropped = source.thumbnail.crop({
    x: Math.round((bounds.x - display.bounds.x) * ratio.x),
    y: Math.round((bounds.y - display.bounds.y) * ratio.y),
    width: Math.round(bounds.width * ratio.x),
    height: Math.round(bounds.height * ratio.y),
  });
  return { ...cropped.getSize(), data: cropped.toBitmap() };
}

/** `getMainWindow` gives Sideglass's window, so the marker goes on its display and does not cover it. */
export function createSelfTestDeps(getMainWindow: () => BrowserWindow | null): SelfTestDeps {
  return {
    async showMarker(colours) {
      const main = getMainWindow();
      const avoid = main && main.isVisible() && !main.isMinimized() ? main.getBounds() : null;
      const display = main ? screen.getDisplayMatching(main.getBounds()) : screen.getPrimaryDisplay();
      const marker = new BrowserWindow({
        ...pickMarkerPosition(display.workArea, avoid, SIZE),
        width: SIZE,
        height: SIZE,
        frame: false,
        thickFrame: false,
        roundedCorners: false,
        hasShadow: false,
        resizable: false,
        focusable: false,
        skipTaskbar: true,
        show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
      });
      try {
        marker.setAlwaysOnTop(true, 'screen-saver');
        await marker.loadURL(markerPage(colours));
        marker.showInactive();
        marker.moveTop();
        await sleep(PAINT_MS);
      } catch (error) {
        marker.destroy();
        throw error;
      }
      return {
        setContentProtection: (on) => marker.setContentProtection(on),
        capture: () => captureArea(marker),
        destroy: () => {
          if (!marker.isDestroyed()) marker.destroy();
        },
      };
    },
    clock: {
      sleep,
      after: (ms, run) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
    },
  };
}
