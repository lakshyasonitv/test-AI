# Two-Step Form Application — Product Requirements

## 1. Purpose

Build an application that allows a user to enter information and upload a file through a simple two-step form. Both steps must appear within the same application page, and the browser URL must not change when the user moves between them.

## 2. Goal

The application should let a user:

1. Enter the required information on Step 1.
2. Continue to Step 2 without navigating to a different URL.
3. Upload a file on Step 2.
4. Review and submit all entered information.

## 3. User Flow

### Step 1 — User Information

The first step should contain a form for basic information. The initial fields may include:

- Full name
- Email address
- Phone number
- Description or additional details

Requirements:

- Required fields must be clearly marked.
- The application must validate the fields before allowing the user to continue.
- Validation messages must appear next to, or directly below, the relevant field.
- Selecting **Next** must display Step 2 without reloading the page or changing the URL.
- Values entered on Step 1 must be retained when the user moves between steps.

### Step 2 — File Upload and Submission

The second step should allow the user to upload a file and submit the completed form.

Requirements:

- Provide a visible file-selection control.
- Support drag-and-drop upload where practical.
- Display the selected file's name and size.
- Allow the user to remove or replace the selected file before submission.
- Show the permitted file types and maximum file size near the upload control.
- Validate file type and size before submission.
- Provide a **Back** button that returns to Step 1 without changing the URL or clearing any data.
- Provide a **Submit** button to send the form data and uploaded file together.

## 4. Navigation and URL Behavior

- The two form steps must be implemented as views or components within a single route.
- The browser URL must remain unchanged when **Next** or **Back** is selected.
- Moving between steps must not trigger a full-page reload.
- Browser history must not receive a separate entry for each form step.
- The current step and all entered data must be maintained in application state.

## 5. Submission Behavior

- The application must prevent duplicate submissions while a request is in progress.
- A loading state must be displayed during submission.
- After a successful submission, show a clear success message or confirmation view.
- If submission fails, show an understandable error and preserve the user's form values and selected file so the user can retry.
- The backend must receive both the form fields and file through a secure request, such as `multipart/form-data`.

## 6. File Upload Rules

The exact limits should be configurable. The default requirements are:

- Maximum number of files: 1
- Maximum file size: 10 MB
- Initially supported formats: PDF, DOC, DOCX, PNG, and JPG/JPEG
- Files with unsupported extensions or MIME types must be rejected.
- Uploaded files must be given a safe server-side name and must not be executed by the server.

## 7. User Experience Requirements

- Display a step indicator, such as **Step 1 of 2** and **Step 2 of 2**.
- Use clear labels and instructions for every field.
- The form must work on desktop, tablet, and mobile screen sizes.
- Keyboard users must be able to complete every action.
- Focus must move to the first relevant field or heading when the step changes.
- Buttons must have clear states for default, hover, focus, disabled, and loading.
- Unsaved entries must not be lost when moving between Step 1 and Step 2.

## 8. Security and Privacy Requirements

- Validate form values and uploaded files on both the client and server.
- Do not rely only on a file extension to determine the file type.
- Sanitize user-provided text before storing or displaying it.
- Do not expose internal file paths, server errors, or sensitive information to the user.
- Transfer data over HTTPS in production.
- Store uploaded content only for as long as required by the product's retention policy.

## 9. Acceptance Criteria

The feature is complete when:

1. A user can fill in all required fields on Step 1.
2. Invalid or missing fields produce clear validation messages.
3. Selecting **Next** opens Step 2 without changing the browser URL.
4. Selecting **Back** returns to Step 1 without changing the browser URL.
5. Values remain populated after moving forward and backward.
6. A user can select, inspect, remove, and replace a file.
7. Invalid file types and oversized files are rejected with useful messages.
8. The form and file can be submitted together successfully.
9. The submit action cannot be triggered repeatedly while processing.
10. Success and failure states are displayed clearly.
11. A failed submission does not erase the user's entered information.
12. The complete flow works with a keyboard and on common mobile and desktop screen sizes.

## 10. Out of Scope for the Initial Version

- Multiple file uploads
- User accounts or authentication
- Saving an unfinished form to continue on another device
- Separate URLs for individual form steps
- Administrative review or management of submitted forms
