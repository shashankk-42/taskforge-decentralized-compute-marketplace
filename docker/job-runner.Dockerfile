ARG BASE_IMAGE=taskforge-gpu:base
FROM ${BASE_IMAGE}

COPY docker/job-entrypoint.py /usr/local/bin/taskforge-run
RUN chmod 0555 /usr/local/bin/taskforge-run
