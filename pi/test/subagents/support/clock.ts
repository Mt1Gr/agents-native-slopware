// Only the stall scenario loads this fixture. Both Pi processes must agree on
// timestamps. Real timers still send a heartbeat every three wall-clock seconds.
export default function clock() {
  const epoch = Number(process.env.PI_TEST_EPOCH);
  if (!epoch) return;
  const now = Date.now;
  Date.now = () => epoch + 3 * (now() - epoch);
}
