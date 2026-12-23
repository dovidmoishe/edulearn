import type { RedisClientType } from 'redis';

/**
 * The correct answers of a generated chat quiz, kept on the server so a
 * submission is graded against what was generated rather than what the
 * client sends back.
 */
export type QuizAnswerKey = { question: string; correctAnswer: string }[];

// Long enough for a user to finish a quiz they left open.
const ANSWER_KEY_TTL_SECONDS = 24 * 60 * 60;

const answerKeyKey = (userId: string, chatId: string) =>
  `quiz:answers:${userId}:${chatId}`;

export async function saveQuizAnswerKey(
  redis: RedisClientType,
  userId: string,
  chatId: string,
  questions: { question: string; correctAnswer: string }[],
) {
  const key: QuizAnswerKey = questions.map(({ question, correctAnswer }) => ({
    question,
    correctAnswer,
  }));
  await redis.set(answerKeyKey(userId, chatId), JSON.stringify(key), {
    EX: ANSWER_KEY_TTL_SECONDS,
  });
}

/** Returns the answer key and deletes it, so each quiz is graded once. */
export async function takeQuizAnswerKey(
  redis: RedisClientType,
  userId: string,
  chatId: string,
): Promise<QuizAnswerKey | null> {
  const stored = await redis.getDel(answerKeyKey(userId, chatId));
  if (!stored) return null;
  return JSON.parse(stored) as QuizAnswerKey;
}
