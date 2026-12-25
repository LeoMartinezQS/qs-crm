"""What the installed program runs. Double click: starts it if needed and opens the CRM paired. At Windows start: runs without opening anything."""
import multiprocessing
import sys

from skiptrace.__main__ import main

if __name__ == "__main__":
    multiprocessing.freeze_support()
    if len(sys.argv) == 1:
        sys.argv.append("open")
    main()
