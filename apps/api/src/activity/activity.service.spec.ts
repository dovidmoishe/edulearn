const whereMock = jest.fn();

jest.mock('../../drizzle', () => ({
  __esModule: true,
  default: {
    select: () => ({ from: () => ({ where: whereMock }) }),
  },
}));

jest.mock('../rewards/rewards.service', () => ({ RewardsService: class {} }));
jest.mock('../roadmap/roadmap.service', () => ({ RoadmapService: class {} }));

import { BadRequestException } from '@nestjs/common';
import { ActivityService } from './activity.service';

describe('ActivityService.submitQuiz', () => {
  const answerKey = [
    { question: 'Q1', correctAnswer: 'A' },
    { question: 'Q2', correctAnswer: 'B' },
    { question: 'Q3', correctAnswer: 'C' },
  ];
  let redis: { getDel: jest.Mock };
  let service: ActivityService;
  let createActivity: jest.SpyInstance;

  beforeEach(() => {
    whereMock.mockReset().mockResolvedValue([]);
    redis = { getDel: jest.fn() };
    service = new ActivityService({} as never, {} as never, redis as never);
    createActivity = jest
      .spyOn(service, 'createActivity')
      .mockResolvedValue({ id: 'activity-1' } as never);
  });

  it('grades against the saved answer key, not the submitted answers', async () => {
    redis.getDel.mockResolvedValue(JSON.stringify(answerKey));

    const result = await service.submitQuiz({
      userId: 'user-1',
      chatId: 'chat-1',
      title: 'Quiz',
      answers: [
        { question: 'Q1', selectedAnswer: 'A', correctAnswer: 'A' },
        { question: 'Q2', selectedAnswer: 'X', correctAnswer: 'X' },
        { question: 'Q3', selectedAnswer: 'Y', correctAnswer: 'Y' },
        { question: 'Q4', selectedAnswer: 'Z', correctAnswer: 'Z' },
      ],
    });

    expect(redis.getDel).toHaveBeenCalledWith('quiz:answers:user-1:chat-1');
    expect(result.score).toBe(1);
    expect(result.totalQuestions).toBe(3);
    expect(createActivity).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', xpEarned: 1 }),
    );
  });

  it('rejects a quiz with no saved answer key', async () => {
    redis.getDel.mockResolvedValue(null);

    await expect(
      service.submitQuiz({
        userId: 'user-1',
        chatId: 'chat-1',
        title: 'Quiz',
        answers: [{ question: 'Q1', selectedAnswer: 'A' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createActivity).not.toHaveBeenCalled();
  });

  it('rejects a submission without a chat', async () => {
    await expect(
      service.submitQuiz({
        userId: 'user-1',
        title: 'Quiz',
        answers: [{ question: 'Q1', selectedAnswer: 'A' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(redis.getDel).not.toHaveBeenCalled();
  });
});
