import inquirer from 'inquirer';
import { inquirerPrompter } from '../../../commands/ingestion/prompter';

jest.mock('inquirer', () => ({ __esModule: true, default: { prompt: jest.fn() } }));

const prompt = inquirer.prompt as unknown as jest.Mock;
const validate = (): true => true;

beforeEach(() => {
  prompt.mockReset();
  prompt.mockResolvedValue({ answer: 'x' });
});

describe('inquirerPrompter', () => {
  it('asks for a secret with a masked password prompt', async () => {
    await inquirerPrompter.secret({ message: 'Password', validate });
    expect(prompt.mock.calls[0]![0][0]).toMatchObject({ type: 'password', mask: '*' });
  });

  it('asks for plain input with an input prompt and passes the default through', async () => {
    await inquirerPrompter.input({ message: 'Port', default: '5432', validate });
    expect(prompt.mock.calls[0]![0][0]).toMatchObject({ type: 'input', default: '5432' });
  });

  it('omits the default when there is none', async () => {
    await inquirerPrompter.input({ message: 'Host', validate });
    expect(prompt.mock.calls[0]![0][0]).not.toHaveProperty('default');
  });

  it('maps confirm and select onto inquirer’s types', async () => {
    prompt.mockResolvedValueOnce({ answer: true });
    expect(await inquirerPrompter.confirm({ message: 'Ok?', default: false })).toBe(true);
    await inquirerPrompter.select({ message: 'Pick', choices: [{ name: 'A', value: 'a' }] });
    expect(prompt.mock.calls[1]![0][0]).toMatchObject({ type: 'list' });
  });
});
