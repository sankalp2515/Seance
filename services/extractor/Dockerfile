# Extractor: oletools + openpyxl on the AWS Lambda Python 3.12 base image.
# Local check:  docker build -t seance-extractor services/extractor
FROM public.ecr.aws/lambda/python:3.12

RUN pip install --no-cache-dir oletools==0.60.2 openpyxl==3.1.5

COPY seance_extractor ${LAMBDA_TASK_ROOT}/seance_extractor

CMD ["seance_extractor.handler.handler"]
