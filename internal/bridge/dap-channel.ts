import {
  errorMessage,
  asRecord,
  numberOr,
  stringOr,
  type DapMessage,
  type EventWaiter,
  type PendingRequest,
  type StopEvent,
  type StopWaiter,
  REQUEST_TIMEOUT,
} from "./dap-protocol";

/**
 * A DAP message channel. It owns framing, request correlation, event queues,
 * and timeouts; it never interprets payloads beyond JSON parsing.
 */
export class DapChannel {
  private buffer = Buffer.alloc(0);
  private nextSeq = 0;
  private sink: ((data: string) => void) | null = null;
  private closed = false;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly eventQueue = new Map<string, Record<string, unknown>[]>();
  private readonly eventWaiters: EventWaiter[] = [];
  private readonly stopQueue: StopEvent[] = [];
  private readonly stopWaiters: StopWaiter[] = [];

  setSink(sink: (data: string) => void): void {
    this.sink = sink;
  }

  isClosed(): boolean {
    return this.closed;
  }

  /** Send a request and resolve with its response body. */
  request(
    command: string,
    args?: Record<string, unknown>,
    timeoutMs = REQUEST_TIMEOUT,
  ): Promise<Record<string, unknown>> {
    if (this.closed || !this.sink) {
      return Promise.reject(new Error("The debug adapter is not connected."));
    }
    const seq = ++this.nextSeq;
    const message = JSON.stringify({
      seq,
      type: "request",
      command,
      ...(args ? { arguments: args } : {}),
    });
    const frame = `Content-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`;
    try {
      this.sink(frame);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(errorMessage(error)));
    }
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(
          new Error(`DAP request timed out after ${Math.round(timeoutMs / 1000)}s: ${command}`),
        );
      }, timeoutMs);
      this.pending.set(seq, { command, resolve: resolvePromise, reject, timer });
    });
  }

  /** Wait for a named event. Queued events are returned first. */
  waitEvent(event: string, timeoutMs = REQUEST_TIMEOUT): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error("The debug adapter is closed."));
    const queued = this.eventQueue.get(event);
    if (queued && queued.length > 0) {
      return Promise.resolve(queued.shift() as Record<string, unknown>);
    }
    return new Promise((resolvePromise, reject) => {
      const waiter: EventWaiter = {
        event,
        resolve: resolvePromise,
        reject,
        timer: setTimeout(() => {
          const index = this.eventWaiters.indexOf(waiter);
          if (index >= 0) this.eventWaiters.splice(index, 1);
          reject(new Error(`Timed out waiting for the ${event} event.`));
        }, timeoutMs),
      };
      this.eventWaiters.push(waiter);
    });
  }

  /** Wait for the next stopped or terminated event. Resolves null on timeout. */
  waitStop(timeoutMs: number): Promise<StopEvent | null> {
    const queued = this.stopQueue.shift();
    if (queued) return Promise.resolve(queued);
    if (this.closed) return Promise.resolve({ kind: "terminated" });
    return new Promise((resolvePromise) => {
      const waiter: StopWaiter = {
        resolve: resolvePromise,
        timer: setTimeout(() => {
          const index = this.stopWaiters.indexOf(waiter);
          if (index >= 0) this.stopWaiters.splice(index, 1);
          resolvePromise(null);
        }, timeoutMs),
      };
      this.stopWaiters.push(waiter);
    });
  }

  /** Drop stop events that belong to an earlier continue. */
  clearStops(): void {
    this.stopQueue.length = 0;
  }

  /** Consume bytes from the adapter. */
  feed(chunk: Buffer): void {
    if (this.closed) return;
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      let separator = this.buffer.indexOf("\r\n\r\n");
      let separatorLength = 4;
      if (separator < 0) {
        separator = this.buffer.indexOf("\n\n");
        separatorLength = 2;
      }
      if (separator < 0) {
        if (this.buffer.length > 65_536)
          this.fail(new Error("The debug adapter sent an oversized header."));
        return;
      }
      const header = this.buffer.subarray(0, separator).toString("utf8");
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        this.buffer = this.buffer.subarray(separator + separatorLength);
        continue;
      }
      const length = Number(match[1]);
      if (!Number.isFinite(length) || length < 0 || length > 16 * 1024 * 1024) {
        this.fail(new Error("The debug adapter sent an invalid content length."));
        return;
      }
      const start = separator + separatorLength;
      if (this.buffer.length < start + length) return;
      const payload = this.buffer.subarray(start, start + length).toString("utf8");
      this.buffer = this.buffer.subarray(start + length);
      let message: DapMessage;
      try {
        message = asRecord(JSON.parse(payload)) as DapMessage;
      } catch (error) {
        this.fail(new Error(`The debug adapter sent invalid JSON: ${errorMessage(error)}`));
        return;
      }
      this.dispatch(message);
      if (this.closed) return;
    }
  }

  close(reason?: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.sink = null;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(
        reason ?? new Error(`The debug adapter closed before ${pending.command} responded.`),
      );
    }
    this.pending.clear();
    for (const waiter of this.eventWaiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(reason ?? new Error("The debug adapter closed."));
    }
    for (const waiter of this.stopWaiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.resolve({ kind: "terminated" });
    }
  }

  private fail(error: Error): void {
    this.close(error);
  }

  private dispatch(message: DapMessage): void {
    if (message.type === "response") {
      const seq = numberOr(message.request_seq, -1);
      const pending = this.pending.get(seq);
      if (!pending) return;
      this.pending.delete(seq);
      clearTimeout(pending.timer);
      if (message.success === false) {
        const text = stringOr(message.message, `DAP request failed: ${pending.command}`);
        pending.reject(new Error(text));
      } else {
        pending.resolve(asRecord(message.body));
      }
      return;
    }
    if (message.type !== "event") return;
    const event = stringOr(message.event, "");
    const body = asRecord(message.body);
    if (event === "stopped") {
      const stop: StopEvent = {
        kind: "stopped",
        reason: stringOr(body.reason, "stopped"),
        threadId:
          typeof body.threadId === "number" && Number.isFinite(body.threadId)
            ? body.threadId
            : undefined,
      };
      const waiter = this.stopWaiters.shift();
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(stop);
      } else if (this.stopQueue.length < 32) {
        this.stopQueue.push(stop);
      }
      return;
    }
    if (event === "terminated" || event === "exited") {
      const stop: StopEvent = { kind: "terminated" };
      const waiter = this.stopWaiters.shift();
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(stop);
      } else if (this.stopQueue.length < 32) {
        this.stopQueue.push(stop);
      }
      return;
    }
    const index = this.eventWaiters.findIndex((waiter) => waiter.event === event);
    if (index >= 0) {
      const waiter = this.eventWaiters.splice(index, 1)[0];
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(body);
      }
      return;
    }
    const queue = this.eventQueue.get(event) ?? [];
    if (queue.length < 32) queue.push(body);
    this.eventQueue.set(event, queue);
  }
}

/** One debug session bound to one workspace. */
