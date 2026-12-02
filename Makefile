.PHONY: setup data build run test docker

setup:            ## create venv and install everything (incl. CLIP)
	python3 -m venv .venv && .venv/bin/pip install -e ".[dev,clip]"

data:             ## download the ~20K review sample from Hugging Face
	.venv/bin/python -m trustcheck.data.fetch

build:            ## train the text model and build the hotel database
	.venv/bin/python -m trustcheck.pipeline --retrain

run:              ## start the app on http://localhost:8000
	.venv/bin/uvicorn api.main:app --reload --port 8000

test:
	.venv/bin/pytest -q

docker:
	docker build -t trustcheck . && docker run -p 8000:8000 trustcheck
