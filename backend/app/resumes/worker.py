"""Process entry point for parsing one untrusted PDF: bytes on stdin, JSON on stdout."""

import resource
import sys

from app.resumes.extract import TIMEOUT_SECONDS, run_worker

MEMORY_LIMIT_BYTES = 1024**3


def main() -> None:
    resource.setrlimit(resource.RLIMIT_CPU, (TIMEOUT_SECONDS, TIMEOUT_SECONDS))
    if sys.platform == "linux":  # macOS doesn't enforce this limit.
        resource.setrlimit(resource.RLIMIT_AS, (MEMORY_LIMIT_BYTES, MEMORY_LIMIT_BYTES))
    sys.stdout.write(run_worker(sys.stdin.buffer.read()))


if __name__ == "__main__":
    main()
