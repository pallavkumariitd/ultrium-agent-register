#!/bin/bash
# Start the Ultrium answer server on AWS. Run from the repository root in Git Bash, after
# `aws configure` (your access key, region ap-south-1). Steps, each safe to re-run:
#
#   bash deploy/aws/launch.sh bucket            make the private S3 bucket for weights
#   bash deploy/aws/launch.sh upload-url FILE   print a 2-hour upload link for one .gguf
#                                               (use it on Pragya: curl -T FILE "<link>")
#   bash deploy/aws/launch.sh up                launch the GPU machine (prints the server URL)
#   bash deploy/aws/launch.sh status            is it ready? prints the URL when it is
#   bash deploy/aws/launch.sh stop | start      pause / resume the machine (stops the GPU charge)
#
# Settings (environment): INSTANCE_TYPE (default g4dn.xlarge = NVIDIA T4), AWS_REGION.
set -euo pipefail
REGION="${AWS_REGION:-$(aws configure get region || echo ap-south-1)}"
TYPE="${INSTANCE_TYPE:-g4dn.xlarge}"
NAME="ultrium-answer"
REPO_URL="https://github.com/pallavkumariitd/ultrium-agent-register"
PAGE_ORIGIN="https://pallavkumariitd.github.io"
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET="ultrium-weights-$ACCOUNT"
HERE="$(cd "$(dirname "$0")" && pwd)"
aws() { command aws --region "$REGION" "$@"; }

files() {   # every .gguf named in agents.json
  python -c "import json;print(' '.join(a['weights']['repo_file'] for a in json.load(open('agents.json'))['agents'] if a.get('weights')))"
}

case "${1:-}" in
bucket)
  aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null || \
    aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration LocationConstraint="$REGION"
  aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  echo "bucket ready: $BUCKET (private)";;

upload-url)
  f="${2:?give the .gguf file name}"
  python "$HERE/presign.py" put "$BUCKET" "$f" "$REGION" 7200;;

up)
  pairs=""
  for f in $(files); do
    aws s3api head-object --bucket "$BUCKET" --key "$f" >/dev/null || { echo "missing in S3: $f (upload it first)"; exit 1; }
    pairs="$pairs $f|$(python "$HERE/presign.py" get "$BUCKET" "$f" "$REGION" 604800)"
  done
  ud=$(mktemp)
  sed -e "s#__REPO_URL__#$REPO_URL#" -e "s#__PAGE_ORIGIN__#$PAGE_ORIGIN#" "$HERE/setup_server.sh" \
    | python -c "import sys;print(sys.stdin.read().replace('__WEIGHTS_URLS__', sys.argv[1].strip()))" "$pairs" > "$ud"
  AMI=$(aws ssm get-parameter --name /aws/service/deeplearning/ami/x86_64/base-oss-nvidia-driver-gpu-ubuntu-22.04/latest/ami-id --query Parameter.Value --output text)
  SG=$(aws ec2 describe-security-groups --filters Name=group-name,Values=$NAME --query 'SecurityGroups[0].GroupId' --output text)
  if [ "$SG" = "None" ]; then
    SG=$(aws ec2 create-security-group --group-name $NAME --description "Ultrium answer server: web only" --query GroupId --output text)
    for p in 80 443; do aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port $p --cidr 0.0.0.0/0; done
  fi
  ID=$(aws ec2 run-instances --image-id "$AMI" --instance-type "$TYPE" --security-group-ids "$SG" \
        --block-device-mappings 'DeviceName=/dev/sda1,Ebs={VolumeSize=80,VolumeType=gp3}' \
        --user-data "file://$ud" --metadata-options HttpTokens=optional \
        --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$NAME}]" \
        --query 'Instances[0].InstanceId' --output text)
  rm -f "$ud"
  echo "launched $ID ($TYPE); waiting for it to run…"
  aws ec2 wait instance-running --instance-ids "$ID"
  ALLOC=$(aws ec2 allocate-address --query AllocationId --output text)       # fixed address = fixed URL
  aws ec2 associate-address --instance-id "$ID" --allocation-id "$ALLOC" >/dev/null
  IP=$(aws ec2 describe-addresses --allocation-ids "$ALLOC" --query 'Addresses[0].PublicIp' --output text)
  echo "server URL (ready in ~10-15 min): https://$(echo "$IP" | tr . -).sslip.io";;

status)
  read -r ID IP STATE < <(aws ec2 describe-instances --filters Name=tag:Name,Values=$NAME Name=instance-state-name,Values=pending,running,stopping,stopped \
      --query 'Reservations[0].Instances[0].[InstanceId,PublicIpAddress,State.Name]' --output text)
  echo "machine $ID: $STATE"
  [ "$STATE" = running ] && curl -s --max-time 10 "https://$(echo "$IP" | tr . -).sslip.io/api/health" && echo || true;;

stop|start)
  ID=$(aws ec2 describe-instances --filters Name=tag:Name,Values=$NAME --query 'Reservations[0].Instances[0].InstanceId' --output text)
  aws ec2 "$1-instances" --instance-ids "$ID" >/dev/null && echo "$1 requested for $ID";;

*) sed -n '2,13p' "$0";;
esac
