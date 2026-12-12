#!/bin/bash
# Runs ONCE on a fresh AWS GPU machine (passed as EC2 "user data" by launch.sh).
# Installs Docker with GPU support, downloads the weights, builds and starts the answer
# server, and puts HTTPS in front of it with a free certificate (Caddy + sslip.io name).
#
# Filled in by launch.sh before launch:
#   REPO_URL      this repository (public), e.g. https://github.com/pallavkumariitd/ultrium-agent-register
#   WEIGHTS_URLS  space-separated "file|presigned-url" pairs for the .gguf files in S3
#   PAGE_ORIGIN   the public page's origin, allowed to call the server
set -euxo pipefail
exec > /var/log/ultrium-setup.log 2>&1
REPO_URL="__REPO_URL__"
WEIGHTS_URLS="__WEIGHTS_URLS__"
PAGE_ORIGIN="__PAGE_ORIGIN__"

# Deep Learning Base AMI already has the NVIDIA driver, Docker and the NVIDIA container toolkit.
systemctl enable --now docker

mkdir -p /models /opt/ultrium
for pair in $WEIGHTS_URLS; do
  f="${pair%%|*}"; url="${pair#*|}"
  [ -s "/models/$f" ] || curl -fL --retry 5 -o "/models/$f" "$url"
done

git clone --depth 1 "$REPO_URL" /opt/ultrium/src
cd /opt/ultrium/src
docker build -f server/Dockerfile -t ultrium-answer .
docker run -d --name answer --restart unless-stopped --gpus all \
  -v /models:/models:ro -e ALLOWED_ORIGINS="$PAGE_ORIGIN" -p 127.0.0.1:8000:8000 ultrium-answer

# HTTPS: the page is served over https, so the server must be too. sslip.io turns the
# machine's public address into a host name, and Caddy gets a free certificate for it.
IP=$(curl -s http://169.254.169.254/latest/meta-data/public-ipv4)
HOST="$(echo "$IP" | tr . -).sslip.io"
docker run -d --name caddy --restart unless-stopped --network host \
  -v /opt/ultrium/caddy:/data caddy:2 caddy reverse-proxy --from "$HOST" --to 127.0.0.1:8000
echo "https://$HOST" > /opt/ultrium/URL
echo "ULTRIUM_READY https://$HOST"
