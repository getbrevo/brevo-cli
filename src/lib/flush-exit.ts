/**
 * Exit once everything written to stdout and stderr has left the process.
 *
 * A bare `process.exit()` drops whatever a pipe has not yet taken. Writes to a pipe are
 * asynchronous, and a reader (`brevo … --json | jq`) only takes what the pipe holds, about
 * 64 KB, before the rest waits in Node's queue; exiting then cuts the output off mid-document.
 * A write's callback fires after every earlier write has been handed over, so an empty write
 * is a drain marker for the stream.
 *
 * A closed pipe (`| head`) fails the write with EPIPE. That is the reader's choice, not an
 * error worth reporting, so it ends the wait like a clean drain.
 */
function drained(stream: NodeJS.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    stream.once('error', () => resolve());
    stream.write('', () => resolve());
  });
}

export async function exitAfterFlush(code: number): Promise<never> {
  await Promise.all([drained(process.stdout), drained(process.stderr)]);
  process.exit(code);
}
