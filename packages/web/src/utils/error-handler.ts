type OperationFeedback = { success: (message: string) => void; error: (message: string) => void };

export async function handleAsyncOperation<T>(
  operation: () => Promise<T>,
  message: OperationFeedback,
  successMessage: string,
  errorMessage: string
): Promise<T | undefined> {
  try {
    const result = await operation();
    message.success(successMessage);
    return result;
  } catch (e: any) {
    message.error(`${errorMessage}: ${e.message || e}`);
    return undefined;
  }
}

