"""Process entry point for parsing one untrusted PDF: bytes on stdin, JSON on stdout."""

import resource
import sys

from app.resumes.extract import CPU_SECONDS, run_worker

# Render's free plan has 512 MB for the server and this process together.
MEMORY_LIMIT_BYTES = 384 * 1024**2


def main() -> None:
    resource.setrlimit(resource.RLIMIT_CPU, (CPU_SECONDS, CPU_SECONDS))
    if sys.platform == "linux":  # macOS doesn't enforce this limit.
        resource.setrlimit(resource.RLIMIT_AS, (MEMORY_LIMIT_BYTES, MEMORY_LIMIT_BYTES))
    sys.stdout.write(run_worker(sys.stdin.buffer.read()))


if __name__ == "__main__":
    main()
