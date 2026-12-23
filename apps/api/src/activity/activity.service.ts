import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { RedisClientType } from 'redis';
import db from '../../drizzle';
import { eq, and, sql, desc, gte } from 'drizzle-orm';
import {
  xpActivity,
  user,
  type User,
  roadmap,
  userReward,
} from '../../lib/db/schema';
import { RewardsService } from '../rewards/rewards.service';
import { SubmitQuizDto } from './dto/submit-quiz.dto';
import { RoadmapService } from '../roadmap/roadmap.service';
import { takeQuizAnswerKey } from './quiz-answer-key';

export type GradedQuizAnswer = {
  question: string;
  selectedAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
};

@Injectable()
export class ActivityService {
  constructor(
    private rewardService: RewardsService,
    private roadmapService: RoadmapService,
    @Inject('REDIS') private readonly redis: RedisClientType,
  ) {}

  private buildActivityPaginationMeta(
    limit: number,
    page: number,
    dataCount: number,
    hasNextPage: boolean,
    total?: number,
  ) {
    const hasExactTotal = total !== undefined;
    const totalPages = hasExactTotal
      ? total > 0
        ? Math.ceil(total / limit)
        : 0
      : page + (hasNextPage ? 1 : 0);
    const visibleTotal =
      total ?? (page - 1) * limit + dataCount + (hasNextPage ? 1 : 0);
    const resolvedHasNextPage = hasExactTotal ? page < totalPages : hasNextPage;

    return {
      page,
      limit,
      count: dataCount,
      total: visibleTotal,
      totalPages,
      hasExactTotal,
      hasNextPage: resolvedHasNextPage,
      hasPrevPage: page > 1,
    };
  }

  /**
   * Records the app's streak bonus entry in the user's history, at most once
   * a day. The server grants the bonus XP itself when it updates the streak,
   * so this never adds XP.
   */
  async recordStreakBonus(userId: string, title: string) {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const [existing] = await db
      .select()
      .from(xpActivity)
      .where(
        and(
          eq(xpActivity.userId, userId),
          eq(xpActivity.type, 'streak'),
          gte(xpActivity.createdAt, startOfDay),
        ),
      )
      .limit(1);
    if (existing) return existing;

    const [newActivity] = await db
      .insert(xpActivity)
      .values({ userId, title, type: 'streak', xpEarned: 1 })
      .returning();
    return newActivity;
  }

  async createActivity(data: {
    userId: string;
    title: string;
    type: 'quiz' | 'chat' | 'streak';
    xpEarned: number;
  }) {
    try {
      const [newActivity] = await db
        .insert(xpActivity)
        .values({
          userId: data.userId,
          title: data.title,
          type: data.type,
          xpEarned: data.xpEarned,
        })
        .returning();

      const userData = await db
        .select()
        .from(user)
        .where(eq(user.id, data.userId));

      if (!userData.length) {
        throw new Error(`User with id ${data.userId} not found`);
      }

      const currentUser = userData[0];
      const newXP = (currentUser.xp || 0) + data.xpEarned;

      let newLevel = 'novice';

      if (newXP >= 5000) {
        newLevel = 'expert';
      } else if (newXP >= 3000) {
        newLevel = 'advanced';
      } else if (newXP >= 1500) {
        newLevel = 'intermediate';
      } else if (newXP >= 500) {
        newLevel = 'beginner';
        console.log(
          `User ${data.userId} reached ${newXP} XP - awarding beginner NFT reward`,
        );
        try {
          await this.rewardService.awardRewardToUser(
            data.userId,
            '5e077518-2122-450d-b469-8388175a5a5f',
          );
          console.log(
            `Successfully awarded beginner NFT to user ${data.userId}`,
          );
        } catch (error) {
          if (
            error.message &&
            error.message.includes('already has this reward')
          ) {
            console.log(
              `User ${data.userId} already has the beginner NFT reward`,
            );
          } else {
            console.error(
              `Failed to award beginner NFT to user ${data.userId}:`,
              error,
            );
          }
        }
      }

      await db
        .update(user)
        .set({
          xp: newXP,
          level: newLevel as
            | 'novice'
            | 'beginner'
            | 'intermediate'
            | 'advanced'
            | 'expert',
        })
        .where(eq(user.id, data.userId));

      return newActivity;
    } catch (error) {
      console.error('Failed to create activity record', error);
      throw error;
    }
  }

  async submitQuiz(submitQuizDto: SubmitQuizDto) {
    if (!submitQuizDto.chatId) {
      throw new BadRequestException('Chat ID is required');
    }

    // Grade against the answers saved when the quiz was generated. Taking
    // the key also means a quiz can only be submitted once.
    const answerKey = await takeQuizAnswerKey(
      this.redis,
      submitQuizDto.userId,
      submitQuizDto.chatId,
    );
    if (!answerKey) {
      throw new BadRequestException(
        'This quiz has expired or was already submitted',
      );
    }

    const validatedAnswers: GradedQuizAnswer[] = answerKey.map(
      (expected, index) => {
        const selectedAnswer =
          submitQuizDto.answers[index]?.selectedAnswer ?? '';
        return {
          question: expected.question,
          selectedAnswer,
          correctAnswer: expected.correctAnswer,
          isCorrect: selectedAnswer.trim() === expected.correctAnswer.trim(),
        };
      },
    );

    return this.recordGradedQuiz({
      userId: submitQuizDto.userId,
      chatId: submitQuizDto.chatId,
      title: submitQuizDto.title,
      validatedAnswers,
    });
  }

  /**
   * Grants XP, and any roadmap NFT, for a quiz the server has graded.
   * Callers must grade the answers themselves; never pass client grading.
   */
  async recordGradedQuiz({
    userId,
    chatId,
    title,
    validatedAnswers,
  }: {
    userId: string;
    chatId?: string;
    title?: string;
    validatedAnswers: GradedQuizAnswer[];
  }) {
    try {
      const correctCount = validatedAnswers.filter((a) => a.isCorrect).length;
      const totalQuestions = validatedAnswers.length;
      const xpEarned = correctCount;

      if (chatId) {
        const roadmapData = await db
          .select()
          .from(roadmap)
          .where(eq(roadmap.chatId, chatId));

        if (roadmapData.length > 0 && roadmapData[0].claimableNFT) {
          const existingReward = await db
            .select()
            .from(userReward)
            .where(
              and(
                eq(userReward.userId, userId),
                eq(userReward.rewardId, roadmapData[0].claimableNFT),
              ),
            );

          if (existingReward.length === 0 && correctCount > 8) {
            await this.roadmapService.checkAndAwardRoadmapNFT(
              roadmapData[0].id,
              userId,
            );
          }
        }
      }

      const activity = await this.createActivity({
        userId,
        title: title || 'Quiz',
        type: 'quiz',
        xpEarned,
      });

      return {
        activity,
        score: correctCount,
        totalQuestions,
        xpEarned,
        validatedAnswers,
        chatId,
      };
    } catch (error) {
      console.error('Failed to submit quiz', error);
      throw error;
    }
  }

  async getActivitiesByUser(
    userId: string,
    pagination?: { limit: number; page: number; includeTotal?: boolean },
  ) {
    try {
      const safeLimit = Math.max(1, Math.min(100, pagination?.limit ?? 10));
      const safePage = Math.max(1, pagination?.page ?? 1);
      const offset = (safePage - 1) * safeLimit;
      const includeTotal = pagination?.includeTotal === true;

      const activitiesQuery = db
        .select({
          id: xpActivity.id,
          title: xpActivity.title,
          xpEarned: xpActivity.xpEarned,
          createdAt: xpActivity.createdAt,
        })
        .from(xpActivity)
        .where(eq(xpActivity.userId, userId))
        .orderBy(desc(xpActivity.createdAt))
        .limit(includeTotal ? safeLimit : safeLimit + 1)
        .offset(offset);

      if (includeTotal) {
        const [activities, [countResult]] = await Promise.all([
          activitiesQuery,
          db
            .select({ count: sql<number>`count(*)` })
            .from(xpActivity)
            .where(eq(xpActivity.userId, userId)),
        ]);

        const total = Number(countResult?.count ?? 0);

        return {
          data: activities,
          pagination: this.buildActivityPaginationMeta(
            safeLimit,
            safePage,
            activities.length,
            safePage * safeLimit < total,
            total,
          ),
        };
      }

      const activityRows = await activitiesQuery;
      const hasNextPage = activityRows.length > safeLimit;
      const activities = hasNextPage
        ? activityRows.slice(0, safeLimit)
        : activityRows;

      return {
        data: activities,
        pagination: this.buildActivityPaginationMeta(
          safeLimit,
          safePage,
          activities.length,
          hasNextPage,
        ),
      };
    } catch (error) {
      console.error(
        `Failed to get activities for user with id ${userId}`,
        error,
      );
      throw error;
    }
  }

  async getQuizActivitiesByUser(userId: string) {
    try {
      return await db
        .select()
        .from(xpActivity)
        .where(and(eq(xpActivity.userId, userId), eq(xpActivity.type, 'quiz')))
        .orderBy(xpActivity.createdAt);
    } catch (error) {
      console.error(
        `Failed to get quiz activities for user with id ${userId}`,
        error,
      );
      throw error;
    }
  }

  async getTotalXpByActivityType(
    userId: string,
    type: 'quiz' | 'chat' | 'streak',
  ) {
    try {
      const result = await db
        .select({ total: sql`sum(${xpActivity.xpEarned})` })
        .from(xpActivity)
        .where(and(eq(xpActivity.userId, userId), eq(xpActivity.type, type)));

      return result[0]?.total || 0;
    } catch (error) {
      console.error(
        `Failed to get total XP for user with id ${userId} and type ${type}`,
        error,
      );
      throw error;
    }
  }

  async getAllActivities() {
    try {
      return await db.select().from(xpActivity).orderBy(xpActivity.createdAt);
    } catch (error) {
      console.error('Failed to get all activities', error);
      throw error;
    }
  }

  async getUserWithActivities(
    userId: string,
  ): Promise<{ user: Partial<User>; activities: any[] }> {
    try {
      // Any signed-in user can view a profile, so only public fields leave.
      const userData = await db
        .select({
          id: user.id,
          name: user.name,
          username: user.username,
          profilePictureURL: user.profilePictureURL,
          learning: user.learning,
          level: user.level,
          xp: user.xp,
          streak: user.streak,
          verified: user.verified,
          quizCompleted: user.quizCompleted,
        })
        .from(user)
        .where(eq(user.id, userId));
      if (!userData.length) {
        throw new Error(`User with id ${userId} not found`);
      }

      const { data: activities } = await this.getActivitiesByUser(userId);

      return {
        user: userData[0],
        activities,
      };
    } catch (error) {
      console.error(
        `Failed to get user with activities for user id ${userId}`,
        error,
      );
      throw error;
    }
  }
}
