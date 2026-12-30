FROM postgres:17
RUN apt-get -o Dir::Etc::sourcelist=sources.list.d/debian.sources -o Dir::Etc::sourceparts=- update \
    && apt-get install -y --no-install-recommends age \
    && rm -rf /var/lib/apt/lists/*
COPY infrastructure/backup/*.sh infrastructure/backup/exclusions.txt /opt/mintyflow/
COPY apps/api/prisma/migrations /opt/mintyflow/migrations
WORKDIR /opt/mintyflow
ENTRYPOINT ["bash", "backup.sh"]
