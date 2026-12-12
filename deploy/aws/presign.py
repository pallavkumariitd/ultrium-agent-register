"""Print a time-limited S3 link: presign.py put|get BUCKET KEY REGION SECONDS (uses your aws configure login)."""
import sys

import boto3

op, bucket, key, region, secs = sys.argv[1:6]
s3 = boto3.client("s3", region_name=region, endpoint_url=f"https://s3.{region}.amazonaws.com")
print(s3.generate_presigned_url("put_object" if op == "put" else "get_object",
                                Params={"Bucket": bucket, "Key": key}, ExpiresIn=int(secs)))
