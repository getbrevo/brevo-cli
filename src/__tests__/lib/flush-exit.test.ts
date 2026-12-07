import { exitAfterFlush } from '../../lib/flush-exit';

type Callback = () => void;

/** A stream whose writes finish only when the test says so, as a full pipe's do. */
function pendingStream() {
  const callbacks: Callback[] = [];
  const handlers: Record<string, () => void> = {};
  const stream = {
    write: jest.fn((_chunk: string, callback?: Callback) => {
      if (callback) callbacks.push(callback);
      return true;
    }),
    once: jest.fn((event: string, handler: () => void) => {
      handlers[event] = handler;
    }),
  };
  return {
    stream: stream as unknown as NodeJS.WriteStream,
    finish: () => callbacks.splice(0).forEach((callback) => callback()),
    fail: () => handlers.error?.(),
  };
}

describe('exitAfterFlush', () => {
  const realStdout = Object.getOwnPropertyDescriptor(process, 'stdout')!;
  const realStderr = Object.getOwnPropertyDescriptor(process, 'stderr')!;
  let exitSpy: jest.SpyInstance;

  const attach = (stdout: NodeJS.WriteStream, stderr: NodeJS.WriteStream) => {
    Object.defineProperty(process, 'stdout', { value: stdout, configurable: true });
    Object.defineProperty(process, 'stderr', { value: stderr, configurable: true });
  };

  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    Object.defineProperty(process, 'stdout', realStdout);
    Object.defineProperty(process, 'stderr', realStderr);
  });

  it('does not exit while stdout still has output queued', async () => {
    const out = pendingStream();
    const err = pendingStream();
    attach(out.stream, err.stream);

    const done = exitAfterFlush(0);
    err.finish();
    await Promise.resolve();
    expect(exitSpy).not.toHaveBeenCalled();

    out.finish();
    await done;
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('does not exit while stderr still has output queued', async () => {
    const out = pendingStream();
    const err = pendingStream();
    attach(out.stream, err.stream);

    const done = exitAfterFlush(1);
    out.finish();
    await Promise.resolve();
    expect(exitSpy).not.toHaveBeenCalled();

    err.finish();
    await done;
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('exits with the code it was given once both streams have drained', async () => {
    const out = pendingStream();
    const err = pendingStream();
    attach(out.stream, err.stream);

    const done = exitAfterFlush(2);
    out.finish();
    err.finish();
    await done;

    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(2);
  });

  it('still exits when the reader has closed the pipe', async () => {
    const out = pendingStream();
    const err = pendingStream();
    attach(out.stream, err.stream);

    const done = exitAfterFlush(0);
    out.fail();
    err.finish();
    await done;

    expect(exitSpy).toHaveBeenCalledWith(0);
  });
});
