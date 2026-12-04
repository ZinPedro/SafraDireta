// O site usa a API como fonte de dados em todos os ambientes.
export const MOCK_API = false;

export const mockDelay = (ms = 600) => new Promise<void>((resolve) => setTimeout(resolve, ms));
