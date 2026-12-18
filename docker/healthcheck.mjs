// the health check of the container: asks the server on this machine whether it is up, and exits 0 when it is
const port = process.env.YARDDOG_PORT ?? "8420";

try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);

    process.exit(response.ok ? 0 : 1);
}
catch {
    process.exit(1);
}
