"""Development launcher: `python core/piluzero.py <command>` (the installed app runs
`resources/core/python.exe -m piluzero_core <command>`, or `resources/core/piluzero.cmd`)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from piluzero_core.cli import main  # noqa: E402

if __name__ == '__main__':
    sys.exit(main())
