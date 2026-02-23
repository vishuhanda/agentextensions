import * as vscode from 'vscode';

const ZEPHYR_API_BASE_URL = 'https://api.zephyrscale.smartbear.com/v2';

interface TestCase {
    id: number;
    key: string;
    name: string;
    project: {
        id: number;
        key: string;
    };
    status: {
        id: number;
        name: string;
    };
    priority: {
        id: number;
        name: string;
    };
    folder?: {
        id: number;
        name: string;
    };
    owner?: {
        accountId: string;
    };
    estimatedTime?: number;
    labels?: string[];
    customFields?: Record<string, unknown>;
    testScript?: {
        type: string;
        text?: string;
        steps?: TestStep[];
    };
}

interface TestStep {
    description: string;
    testData?: string;
    expectedResult?: string;
}

interface CreateTestCaseRequest {
    projectKey: string;
    name: string;
    statusName?: string;
    priorityName?: string;
    folderId?: number;
    ownerId?: string;
    labels?: string[];
    testScript?: {
        type: string;
        text?: string;
        steps?: TestStep[];
    };
}

interface UpdateTestCaseBddRequest {
    testScript: {
        type: 'BDD';
        text: string;
    };
}

function getConfig(): { apiToken: string; projectKey: string } {
    const config = vscode.workspace.getConfiguration('zephyrAgent');
    const apiToken = config.get<string>('apiToken') || '';
    const projectKey = config.get<string>('projectKey') || '';
    return { apiToken, projectKey };
}

function getHeaders(): Record<string, string> {
    const { apiToken } = getConfig();
    if (!apiToken) {
        throw new Error('Zephyr API token not configured. Set it in Settings > Zephyr Agent > API Token');
    }
    return {
        'Authorization': `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
    };
}

async function getTestCase(testCaseKey: string): Promise<TestCase> {
    const response = await fetch(`${ZEPHYR_API_BASE_URL}/testcases/${testCaseKey}`, {
        method: 'GET',
        headers: getHeaders(),
    });
    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get test case ${testCaseKey}: ${response.status} ${response.statusText} - ${errorText}`);
    }
    return response.json() as Promise<TestCase>;
}

async function createTestCase(request: CreateTestCaseRequest): Promise<TestCase> {
    const response = await fetch(`${ZEPHYR_API_BASE_URL}/testcases`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(request),
    });
    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to create test case: ${response.status} ${response.statusText} - ${errorText}`);
    }
    return response.json() as Promise<TestCase>;
}

async function deleteTestCase(testCaseKey: string): Promise<void> {
    const response = await fetch(`${ZEPHYR_API_BASE_URL}/testcases/${testCaseKey}`, {
        method: 'DELETE',
        headers: getHeaders(),
    });
    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to delete test case ${testCaseKey}: ${response.status} ${response.statusText} - ${errorText}`);
    }
}

async function updateTestCaseBdd(testCaseKey: string, bddScript: string): Promise<TestCase> {
    const request: UpdateTestCaseBddRequest = {
        testScript: {
            type: 'BDD',
            text: bddScript,
        },
    };
    const response = await fetch(`${ZEPHYR_API_BASE_URL}/testcases/${testCaseKey}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(request),
    });
    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to update test case BDD ${testCaseKey}: ${response.status} ${response.statusText} - ${errorText}`);
    }
    return response.json() as Promise<TestCase>;
}

function formatTestCase(testCase: TestCase): string {
    let result = `### Test Case: ${testCase.key}\n`;
    result += `**Name:** ${testCase.name}\n`;
    if (testCase.project?.key) {
        result += `**Project:** ${testCase.project.key}\n`;
    }
    result += `**Status:** ${testCase.status?.name || 'N/A'}\n`;
    result += `**Priority:** ${testCase.priority?.name || 'N/A'}\n`;
    if (testCase.folder) {
        result += `**Folder:** ${testCase.folder.name}\n`;
    }
    if (testCase.labels && testCase.labels.length > 0) {
        result += `**Labels:** ${testCase.labels.join(', ')}\n`;
    }
    if (testCase.testScript) {
        result += `\n**Test Script Type:** ${testCase.testScript.type}\n`;
        if (testCase.testScript.text) {
            result += `\n\`\`\`gherkin\n${testCase.testScript.text}\n\`\`\`\n`;
        }
        if (testCase.testScript.steps && testCase.testScript.steps.length > 0) {
            result += `\n**Steps:**\n`;
            testCase.testScript.steps.forEach((step, index) => {
                result += `${index + 1}. ${step.description}\n`;
                if (step.testData) {
                    result += `   - Test Data: ${step.testData}\n`;
                }
                if (step.expectedResult) {
                    result += `   - Expected: ${step.expectedResult}\n`;
                }
            });
        }
    }
    result += '\n---\n';
    return result;
}

const ZEPHYR_PARTICIPANT_ID = 'zephyr-agent.zephyr';

export function activate(context: vscode.ExtensionContext) {
    const handler: vscode.ChatRequestHandler = async (
        request: vscode.ChatRequest,
        _context: vscode.ChatContext,
        stream: vscode.ChatResponseStream,
        _token: vscode.CancellationToken
    ): Promise<vscode.ChatResult> => {
        try {
            const { projectKey } = getConfig();

            // Handle /get command - get test case by key
            if (request.command === 'get') {
                const keyMatch = request.prompt.match(/[A-Z0-9]+-T\d+/i);
                if (!keyMatch) {
                    stream.markdown('Please provide a test case key. Example: `@zephyr /get A1-T123`');
                    return { metadata: { command: 'get' } };
                }
                const testCaseKey = keyMatch[0].toUpperCase();
                stream.progress(`Fetching test case ${testCaseKey}...`);
                const testCase = await getTestCase(testCaseKey);
                stream.markdown(formatTestCase(testCase));
                return { metadata: { command: 'get' } };
            }

            // Handle /create command - create new test case
            if (request.command === 'create') {
                const name = request.prompt.trim();
                if (!name) {
                    stream.markdown('Please provide a test case name. Example: `@zephyr /create Login validation test`');
                    return { metadata: { command: 'create' } };
                }
                if (!projectKey) {
                    stream.markdown('**Error:** Project key not configured. Set it in Settings > Zephyr Agent > Project Key');
                    return { metadata: { command: 'create' } };
                }
                stream.progress(`Creating test case "${name}"...`);
                const testCase = await createTestCase({
                    projectKey,
                    name,
                    statusName: 'Draft',
                });
                stream.markdown(`**Test case created successfully!**\n\n`);
                stream.markdown(formatTestCase(testCase));
                return { metadata: { command: 'create' } };
            }

            // Handle /delete command - delete test case
            if (request.command === 'delete') {
                const keyMatch = request.prompt.match(/[A-Z0-9]+-T\d+/i);
                if (!keyMatch) {
                    stream.markdown('Please provide a test case key. Example: `@zephyr /delete A1-T123`');
                    return { metadata: { command: 'delete' } };
                }
                const testCaseKey = keyMatch[0].toUpperCase();
                stream.progress(`Deleting test case ${testCaseKey}...`);
                await deleteTestCase(testCaseKey);
                stream.markdown(`**Test case ${testCaseKey} deleted successfully!**`);
                return { metadata: { command: 'delete' } };
            }

            // Handle /bdd command - update test case with BDD script
            if (request.command === 'bdd') {
                const keyMatch = request.prompt.match(/[A-Z0-9]+-T\d+/i);
                if (!keyMatch) {
                    stream.markdown('Please provide a test case key and BDD script. Example:\n\n```\n@zephyr /bdd A1-T123\nFeature: Login\n  Scenario: Valid login\n    Given user is on login page\n    When user enters valid credentials\n    Then user should be logged in\n```');
                    return { metadata: { command: 'bdd' } };
                }
                const testCaseKey = keyMatch[0].toUpperCase();
                const bddScript = request.prompt.replace(keyMatch[0], '').trim();
                if (!bddScript) {
                    stream.markdown('Please provide the BDD script after the test case key.');
                    return { metadata: { command: 'bdd' } };
                }
                stream.progress(`Updating test case ${testCaseKey} with BDD script...`);
                const testCase = await updateTestCaseBdd(testCaseKey, bddScript);
                stream.markdown(`**Test case ${testCaseKey} updated with BDD script!**\n\n`);
                stream.markdown(formatTestCase(testCase));
                return { metadata: { command: 'bdd' } };
            }

            // Default behavior - show help
            stream.markdown(getHelpMessage());
            return { metadata: { command: 'default' } };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
            stream.markdown(`**Error:** ${errorMessage}`);
            return { metadata: { command: 'error' } };
        }
    };

    const participant = vscode.chat.createChatParticipant(ZEPHYR_PARTICIPANT_ID, handler);
    participant.iconPath = new vscode.ThemeIcon('beaker');
    
    context.subscriptions.push(participant);
}

function getHelpMessage(): string {
    return `## Zephyr Scale Agent Help

I can help you manage test cases in Zephyr Scale.

### Available Commands:
- **\`@zephyr /get <key>\`** - Get a test case by key (e.g., \`@zephyr /get A1-T123\`)
- **\`@zephyr /create <name>\`** - Create a new test case (e.g., \`@zephyr /create Login validation test\`)
- **\`@zephyr /delete <key>\`** - Delete a test case (e.g., \`@zephyr /delete A1-T123\`)
- **\`@zephyr /bdd <key> <script>\`** - Update test case with BDD script

### Configuration Required:
Set these in VS Code Settings (Ctrl+,) under "Zephyr Agent":
- **API Token** - Your Zephyr Scale API token
- **Project Key** - Default project key for creating test cases

### Examples:
\`\`\`
@zephyr /get A1-T17550
@zephyr /create User authentication test
@zephyr /delete A1-T99
@zephyr /bdd A1-T42
Feature: Login
  Scenario: Valid credentials
    Given user is on login page
    When user enters valid credentials
    Then user is logged in
\`\`\`
`;
}

export function deactivate() {}
