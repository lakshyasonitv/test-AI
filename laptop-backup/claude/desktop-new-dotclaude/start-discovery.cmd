@echo off
cd /d "C:\Users\Lakshya Soni\Documents\testbench\wt-disc-s1"
set PORT=3002
set RECORDER_ENABLED=true
set LIVE_PDF_TRIAL=true
set LIVE_STORE_TRIAL=true
set TEST_ASSET_UPLOAD_ENABLED=true
set AUTH_ENABLED=false
set RECORDER_ALLOW_PRIVATE_NETWORK=true
node --env-file="C:\Users\Lakshya Soni\Documents\testbench\test-AI\.env" --import tsx src/server/index.ts
