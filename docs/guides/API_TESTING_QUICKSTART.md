# API testing quick start

Open a project and select its API tests tab. Salesforce projects use an org connection and record types. Other projects use HTTP requests.

## HTTP websites

1. In **Request setup**, configure project authentication and variables. Keep tokens and passwords in secret variables or the project authentication card.
2. Use **Suggest tests** with known paths and expected results, type a request, paste cURL, or add a Postman collection. With `HTTP_OPENAPI_IMPORT_ENABLED=true`, you can also import OpenAPI 3 JSON after choosing the base URL.
3. Review each draft's URL, authentication, body and checks. OpenAPI imports use declared success statuses where available. Fill in generated variables and any required body. External references are not fetched.
4. Tick the drafts to approve and save. Run against a test environment. An admin must mark a host as a test system before requests that change data can run.
5. Inspect the response and check results. A network or configuration error needs investigation before treating the result as an application defect.

## Salesforce

1. Connect the intended test org and select a record type.
2. Describe the behavior and expected result, then select **Suggest tests**.
3. Review the fields and checks, approve selected drafts, and inspect the run results. Review record cleanup settings before running tests that create records.

## Good practices

- Cover successful requests, invalid input, missing records and role or permission boundaries.
- Use separate test credentials and environments. Avoid production writes and sensitive data in prompts or example payloads.
- Check the API contract for expected status codes and response fields. Review generated checks before approval.
- Limit request rates and review any cleanup needed after tests that create or modify data.
