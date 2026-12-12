# Ultrium Agent Register

Public page for Ultrium's medical agents: which are trained, how they score on held-out exam
questions, and (once the answer server is running) a place to ask the trained ones a question.

- **Page** (this folder's `index.html`, `style.css`, `app.js`, `agents.json`): static, served by GitHub Pages.
- **Answer server** (`server/`): runs the trained agents (4-bit GGUF on a GPU) and streams answers.
- **`config.js`** holds the answer server's address. Empty = not deployed yet; trained agents then say
  "Live answers need AWS credits".

## Add a newly trained agent
1. On Pragya: `qsub -v AGENT=<id>,ADAPTER=<adapter dir>,TAG=<tag> hpc/export_gguf.pbs` (pdf2dataset) → one `.gguf`.
2. Add a `weights` block for the agent in `agents.json` (file name, version, scores, example questions).
3. Upload the `.gguf` to the S3 bucket (below), push, and restart the server (`launch.sh stop`, `start`).

## Turn on live answers (AWS)
Needs AWS credits; a g4dn.xlarge (NVIDIA T4) uses about $0.58/hour, about $420/month if always on.
1. `aws configure` on the laptop (access key of a user allowed to use EC2, S3 and SSM; region `ap-south-1`).
2. `bash deploy/aws/launch.sh bucket`
3. `bash deploy/aws/launch.sh upload-url pathology_agent-v2r2-Q4_K_M.gguf` → on Pragya (login03, proxy on):
   `curl -T ~/flash/export/pathology_agent-v2r2-Q4_K_M.gguf "<link>"`
4. `bash deploy/aws/launch.sh up` → prints `https://<address>.sslip.io`; `launch.sh status` until it answers.
5. Put that address in `config.js`, push. The page switches on questions by itself.
6. Set an AWS Budget alert so credits cannot run out unnoticed.

Weights are never public: they live in a private S3 bucket and on the server only.

## Local preview
`python run_local.py` (as published) · `LIVE=1 python run_local.py` (with a stand-in model).

Research preview: answers can be wrong and are not medical advice.
