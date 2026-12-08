@echo off
cd /d "C:\Users\Lakshya Soni\Documents\testbench\test-AI-recorder-agent"
set RECORDER_ENABLED=true
set LIVE_PDF_TRIAL=true
set LIVE_STORE_TRIAL=true
set TEST_ASSET_UPLOAD_ENABLED=true
set AUTH_ENABLED=false
node --env-file="C:\Users\Lakshya Soni\Documents\testbench\test-AI\.env" --import tsx src/server/index.ts
