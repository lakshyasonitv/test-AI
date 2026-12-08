@echo off
cd /d "C:\Users\Lakshya Soni\Documents\testbench\wt-case-fix"
set SITE_MODEL_DIR=C:\Users\Lakshya Soni\Documents\testbench\wt-sm-demo\.testbench
set PORT=3003
set RECORDER_ENABLED=true
set LIVE_PDF_TRIAL=true
set LIVE_STORE_TRIAL=true
set TEST_ASSET_UPLOAD_ENABLED=true
set AUTH_ENABLED=false
set SALESFORCE_OAUTH_ENABLED=false
set RECORDER_ALLOW_PRIVATE_NETWORK=true
node --env-file="C:\Users\Lakshya Soni\Documents\testbench\test-AI\.env" --import tsx src/server/index.ts
