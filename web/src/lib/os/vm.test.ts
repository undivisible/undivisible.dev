import { expect, test } from "bun:test";
import { vm } from "./vm";

test("touch clicks reach their guest coordinates through signed-byte mouse packets", async () => {
  let x = 512;
  let y = 350;
  let dx = 0;
  let dy = 0;
  let frame: ReturnType<typeof setTimeout> | undefined;
  const clicks: { x: number; y: number }[] = [];
  const flush = () => {
    x = Math.max(0, Math.min(1022, x + dx));
    y = Math.max(0, Math.min(698, y - dy));
    dx = dy = 0;
  };
  const decode = (value: number) => (value & 255) - (value < 0 ? 256 : 0);
  Object.defineProperty(vm, "emulator", {
    configurable: true,
    writable: true,
    value: {
      keyboard_set_enabled() {},
      bus: {
        send(name: string, data: unknown) {
          if (name === "mouse-delta" && Array.isArray(data)) {
            dx += decode(data[0]);
            dy += decode(data[1]);
            clearTimeout(frame);
            frame = setTimeout(flush, 0);
          }
          if (name === "mouse-click" && Array.isArray(data)) {
            flush();
            if (data[0]) clicks.push({ x, y });
          }
        },
      },
    },
  });
  try {
    // A fast first tap must finish calibration before pressing the button.
    void vm.touchAt(104, 183, 512, 350);
    await vm.touchButton(true);
    await vm.touchButton(false);
    // A later tap crosses most of both axes, beyond one PS/2 packet.
    void vm.touchAt(495, 17, 512, 350);
    await vm.touchButton(true);
    await vm.touchButton(false);
    expect(clicks).toEqual([
      { x: 208, y: 366 },
      { x: 990, y: 34 },
    ]);
  } finally {
    vm.stop();
    clearTimeout(frame);
  }
});
