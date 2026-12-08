---
name: upload-file
description: Attach the supplied file to a record, or submit it through a native HTTPS form, and prove the application stored it.
taskKinds: [upload_file]
tools: [click, search, scroll, upload, upload_input, reopen, stop]
verifiers: [attachmentOnReopenedRecord, nativeFormReceipt, roundTripDownload]
commits: false
maxTurns: 18
---

# Upload a file

The run proposes one action per turn from the accessibility tree. Code checks every action and decides pass or fail from what the application shows; the model never reports a verdict. The sections that start with Locate, Navigate and Act are the instructions shown to the model each turn. Evidence says what code accepts as proof.

## Locate (record)

- Find the requested record and its file upload control. Choose actions from the accessibility tree. (No deterministic check.)

## Locate (form)

- Find the form for the user’s request. Choose upload_input with an id from Native file inputs. Use the form heading and destination to distinguish inputs. Testbench fills and submits only the selected form. (Backed by: nativeFormReceipt)

## Navigate

- If a relevant section appears only as a heading, scroll to it with {"action":"scroll","name":"exact heading"} and inspect the new screen. A bare scroll moves down. (No deterministic check.)
- Use search only for navigation. Use click for navigation and for dismissing the upload completion dialog. Do not change anything except uploading the supplied PDF. (Backed by: clickRefused, assertSearchControl, assertLinkInOrigin)

## Act (record)

- Choose upload only on the open record. After uploading, dismiss any completion dialog, reopen, and open the file list if needed. Never upload twice. (Backed by: attachmentOnReopenedRecord)

## Act (form)

- Use upload_input for forms. Never click a submit button or choose an HTTP destination. (Backed by: clickRefused)

## Evidence

- The file is uploaded under a name with a random code, so only this run's upload can be listed on the reopened record. (Backed by: attachmentOnReopenedRecord)
- A native form passes only when its response names the exact filename and says it accepted it. (Backed by: nativeFormReceipt)
- A round trip passes only when the downloaded bytes equal the submitted file. (Backed by: roundTripDownload)
- Every element the model names must be one visible element with that exact role and name, and a link must stay on the authorized origin. (Backed by: isUniqueVisible, assertLinkInOrigin)
- The same action failing twice on an unchanged screen, or three invalid replies, ends the run. (Backed by: FailureTracker, InvalidReplies)
