SHELL := cmd.exe
.SHELLFLAGS := /d /c

PYTHON ?= python
VENV_DIR := .venv
VENV_PYTHON := $(VENV_DIR)/Scripts/python.exe

.PHONY: setup run clean

setup: $(VENV_PYTHON)
	@$(VENV_PYTHON) -m pip install -r requirements.txt

$(VENV_PYTHON):
	@$(PYTHON) -m venv $(VENV_DIR)

run: setup
	@$(VENV_PYTHON) server.py

clean:
	@if exist "$(VENV_DIR)" rmdir /s /q "$(VENV_DIR)"
	@for /d /r . %%d in (__pycache__ .pytest_cache) do @if exist "%%d" rmdir /s /q "%%d"
