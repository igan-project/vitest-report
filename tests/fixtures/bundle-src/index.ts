import { greet } from "./greet.js";
import { Counter } from "./counter.js";

export const units = {
  day: 86_400_000,
  hour: 3_600_000,
  minute: 60_000,
  second: 1000,
};

export const months = ["janvier", "février", "mars", "avril", "mai", "juin"];

export function shout(name: string): string {
  return greet(name).toUpperCase() + "!";
}

export { Counter, greet };
