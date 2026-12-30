FROM alpine:3.21

RUN apk add --no-cache openssh-client

COPY entrypoint.sh /usr/local/bin/tg-proxy-entrypoint
RUN chmod 0755 /usr/local/bin/tg-proxy-entrypoint

ENTRYPOINT ["/usr/local/bin/tg-proxy-entrypoint"]
