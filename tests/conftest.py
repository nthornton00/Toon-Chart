import os
import tempfile

# Tests use a throwaway database unless TEST_DATABASE_URL points at another one.
os.environ["DATABASE_URL"] = os.getenv(
    "TEST_DATABASE_URL", f"sqlite:///{tempfile.mkdtemp()}/test.db"
)
os.environ["SECRET_KEY"] = "test-secret-that-is-long-enough-for-hs256"
