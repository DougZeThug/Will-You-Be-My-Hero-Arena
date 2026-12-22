"""Every job starts here: `blender -P main.py -- <job.json>` runs the module for its tool."""

import importlib
import os
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import common  # noqa: E402  (Blender does not put a script's own folder on the path.)

common.run(importlib.import_module)
