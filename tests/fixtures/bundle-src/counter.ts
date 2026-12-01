export class Counter {
  count = 0;

  increment(by = 1): number {
    this.count += by;
    return this.count;
  }

  reset(): void {
    this.count = 0;
  }
}
