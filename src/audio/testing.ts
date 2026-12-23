/**
 * A small fake Web Audio implementation, enough for the engine and the tests:
 * params that remember what was scheduled, nodes that remember what they were
 * connected to, and an advanceable clock. It is not shipped — nothing in the
 * game imports it.
 */
export interface Scheduled {
  type: "set" | "lin" | "exp" | "target";
  value: number;
  time: number;
}

export class MockParam {
  value = 0;
  peak = 0;
  scheduled: Scheduled[] = [];

  private push(type: Scheduled["type"], value: number, time: number): void {
    this.value = value;
    if (value > this.peak) this.peak = value;
    this.scheduled.push({ type, value, time });
  }

  setValueAtTime(value: number, time: number): void {
    this.push("set", value, time);
  }

  linearRampToValueAtTime(value: number, time: number): void {
    this.push("lin", value, time);
  }

  exponentialRampToValueAtTime(value: number, time: number): void {
    if (value <= 0) throw new Error("exponentialRampToValueAtTime target must be > 0");
    this.push("exp", value, time);
  }

  setTargetAtTime(value: number, _time: number, _constant: number): void {
    this.push("target", value, _time);
  }

  cancelScheduledValues(_time: number): void {
    this.scheduled.length = 0;
  }
}

export class MockNode {
  readonly connections: MockNode[] = [];
  constructor(readonly kind: string) {}

  connect<T>(target: T): T {
    this.connections.push(target as unknown as MockNode);
    return target;
  }

  disconnect(): void {
    this.connections.length = 0;
  }
}

export class MockSource extends MockNode {
  started = false;
  stopped = false;
  startTime = 0;
  stopTime = Number.POSITIVE_INFINITY;

  start(time = 0): void {
    this.started = true;
    this.startTime = time;
  }

  stop(time = 0): void {
    this.stopped = true;
    this.stopTime = time;
  }
}

export class MockOscillator extends MockSource {
  type = "sine";
  readonly frequency = new MockParam();
  readonly detune = new MockParam();
  constructor() {
    super("osc");
  }
}

export class MockBufferSource extends MockSource {
  buffer: MockBuffer | null = null;
  loop = false;
  readonly playbackRate = new MockParam();
  constructor() {
    super("buffer");
  }
}

export class MockGain extends MockNode {
  readonly gain = new MockParam();
  constructor() {
    super("gain");
  }
}

export class MockFilter extends MockNode {
  type = "lowpass";
  readonly frequency = new MockParam();
  readonly Q = new MockParam();
  constructor() {
    super("filter");
  }
}

export class MockPanner extends MockNode {
  readonly pan = new MockParam();
  constructor() {
    super("panner");
  }
}

export class MockCompressor extends MockNode {
  readonly threshold = new MockParam();
  readonly knee = new MockParam();
  readonly ratio = new MockParam();
  readonly attack = new MockParam();
  readonly release = new MockParam();
  constructor() {
    super("compressor");
  }
}

export class MockShaper extends MockNode {
  curve: Float32Array | null = null;
  oversample = "none";
  constructor() {
    super("shaper");
  }
}

export class MockBuffer {
  private readonly data: Float32Array[];
  constructor(
    readonly channels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.data = Array.from({ length: channels }, () => new Float32Array(length));
  }

  copyToChannel(src: Float32Array, channel = 0): void {
    this.data[channel].set(src.subarray(0, Math.min(src.length, this.length)));
  }

  getChannelData(channel = 0): Float32Array {
    return this.data[channel];
  }
}

export class MockAudioContext {
  state: "suspended" | "running" | "closed" = "suspended";
  currentTime = 0;
  sampleRate = 48000;
  readonly destination = new MockNode("destination");
  readonly nodes: MockNode[] = [];
  resumeCalls = 0;
  suspendCalls = 0;
  closeCalls = 0;

  private track<T extends MockNode>(node: T): T {
    this.nodes.push(node);
    return node;
  }

  createGain(): MockGain {
    return this.track(new MockGain());
  }

  createOscillator(): MockOscillator {
    return this.track(new MockOscillator());
  }

  createBufferSource(): MockBufferSource {
    return this.track(new MockBufferSource());
  }

  createBiquadFilter(): MockFilter {
    return this.track(new MockFilter());
  }

  createStereoPanner(): MockPanner {
    return this.track(new MockPanner());
  }

  createDynamicsCompressor(): MockCompressor {
    return this.track(new MockCompressor());
  }

  createWaveShaper(): MockShaper {
    return this.track(new MockShaper());
  }

  createBuffer(channels: number, length: number, sampleRate: number): MockBuffer {
    return new MockBuffer(channels, length, sampleRate);
  }

  resume(): Promise<void> {
    this.resumeCalls++;
    this.state = "running";
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.suspendCalls++;
    this.state = "suspended";
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closeCalls++;
    this.state = "closed";
    return Promise.resolve();
  }

  advance(seconds: number): void {
    this.currentTime += seconds;
  }

  get gains(): MockGain[] {
    return this.nodes.filter((n): n is MockGain => n instanceof MockGain);
  }

  get sources(): MockSource[] {
    return this.nodes.filter((n): n is MockSource => n instanceof MockSource);
  }

  /** Sources that have started and whose stop time has not passed. */
  get live(): MockSource[] {
    return this.sources.filter((s) => s.started && s.stopTime > this.currentTime);
  }

  countInstances(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const node of this.nodes) out[node.kind] = (out[node.kind] ?? 0) + 1;
    return out;
  }
}

export class MockStorage {
  readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}
