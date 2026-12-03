# Oracle runner: headless LibreOffice + python3-uno, packaged as a Lambda container image.
# Local run (same image, same sandbox limits):
#   docker build -t seance-runner services/runner
#   docker run --rm --network none --memory 2g --read-only --tmpfs /tmp:rw,size=512m \
#     -v "$PWD/job.json:/job/job.json:ro" --entrypoint python3 seance-runner -m seance_runner.cli /job/job.json
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    HOME=/tmp \
    SOFFICE=/usr/bin/soffice \
    PYTHONDONTWRITEBYTECODE=1 \
    LANG=C.UTF-8

RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-calc-nogui libreoffice-script-provider-python python3-uno python3-pip ca-certificates \
 && pip3 install --no-cache-dir --break-system-packages awslambdaric==3.0.0 boto3==1.35.90 \
 && apt-get purge -y python3-pip && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

WORKDIR /var/task
COPY seance_runner ./seance_runner

ENTRYPOINT ["python3", "-m", "awslambdaric"]
CMD ["seance_runner.handler.handler"]
