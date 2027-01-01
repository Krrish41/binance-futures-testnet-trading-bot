import { find } from "./dom.ts";
import { OrderDesk } from "./order-desk.ts";
import { Second } from "./second.ts";
import { Stage } from "./stage.ts";
import { Terminal } from "./terminal.ts";
import { ToolDesk } from "./tool-order.ts";

const stage = new Stage();
const second = new Second();
const terminal = new Terminal();
const desk = new OrderDesk(stage);
const tool = new ToolDesk(stage);

stage.onMarket = () => {
  desk.nameButtons();
  tool.showCoin();
  tool.showGain();
  terminal.show(stage.market.symbol, "BUY");
};
stage.onScene = () => {
  desk.showCoin();
  tool.showCoin();
};
stage.onPrice = () => {
  desk.showGain();
  tool.showGain();
};
desk.onOrder = (side) => terminal.show(stage.market.symbol, side);
tool.onOrder = (order, hasCoin) => second.show(order, hasCoin);
tool.onGain = (gain) => second.showGain(gain);

terminal.show(stage.market.symbol, "BUY");
second.start();
desk.start();
stage.start();
tool.start();

for (const metal of document.querySelectorAll<HTMLElement>(".second, .terminal")) {
  metal.addEventListener("pointermove", ({ clientX, clientY }) => {
    const { left, top } = metal.getBoundingClientRect();
    metal.style.setProperty("--light-x", `${clientX - left}px`);
    metal.style.setProperty("--light-y", `${clientY - top}px`);
  });
}

// A link to a part of the page takes the keyboard along.
for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
  link.addEventListener("click", () => find(link.hash.slice(1)).focus({ preventScroll: true }));
}
