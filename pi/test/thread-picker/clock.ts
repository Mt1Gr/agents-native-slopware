export default function clock() {
  const start = Date.now;
  const offset = Date.parse(process.env.PI_TEST_NOW!) - start();
  Date.now = () => start() + offset;
}
