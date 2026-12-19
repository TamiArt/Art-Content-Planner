import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router';
import { useAppContext } from '../context/AppContext';
import type { MonthlyPlan, Post } from '../types';
import { goalColors, goalLabels } from '../utils/contentLabels';
import { logger } from '../utils/logger';
import { commitMonthlyPlan } from '../utils/planner';
import { displayDate } from '../utils/date';
import PlatformBadge from '../components/planner/PlatformBadge';
import { CheckCircle, XCircle, Calendar } from 'lucide-react';

type ContentPlanReviewState = {
  posts?: Post[];
  monthlyPlan?: MonthlyPlan;
};

const ContentPlanReview: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { data, approveMonthlyPlan } = useAppContext();
  const approved = useRef(false);

  const [generatedPosts, setGeneratedPosts] = useState<Post[]>([]);
  const [monthlyPlanData, setMonthlyPlanData] = useState<MonthlyPlan | null>(null);
  const [isApproving, setIsApproving] = useState(false);

  useEffect(() => {
    // Get generated posts from navigation state
    const state = location.state as ContentPlanReviewState | null;

    if (state?.posts && state.posts.length > 0) {
      logger.debug('Content Plan Review - received posts:', state.posts.length);
      setGeneratedPosts(state.posts);
      setMonthlyPlanData(state.monthlyPlan ?? null);
    } else {
      logger.debug('No posts found in navigation state, redirecting to generator');
      navigate('/generate');
    }
  }, [location.state, navigate]);

  const handleApprove = () => {
    if (!monthlyPlanData || !generatedPosts.length || approved.current) return;
    const candidate = commitMonthlyPlan(data, monthlyPlanData, generatedPosts);
    if (candidate === data) { alert('Все выбранные слоты уже заняты или этот план сохранён. Существующие записи не изменены.'); return; }
    approved.current = true;
    setIsApproving(true);
    approveMonthlyPlan(monthlyPlanData, generatedPosts);
    navigate(`/calendar?date=${monthlyPlanData.month}-01`, {replace:true});
  };

  const handleReject = () => {
    if (confirm('Отклонить этот контент-план? Все сгенерированные посты будут потеряны.')) {
      navigate('/generate');
    }
  };


  if (generatedPosts.length === 0) {
    return (
      <div className="content-plan-review">
        <div className="card" style={{ textAlign: 'center', padding: '3rem' }}>
          <h2>Загрузка контент-плана...</h2>
          <p>Если эта страница не обновляется, вернитесь к генератору.</p>
        </div>
      </div>
    );
  }

  const monthName = displayDate(generatedPosts[0].date, { month: 'long', year: 'numeric' });
  const newCount = monthlyPlanData ? commitMonthlyPlan(data,monthlyPlanData,generatedPosts).posts.length - data.posts.length : 0;

  return (
    <div className="content-plan-review">
      <header className="page-header">
        <div>
          <h1>Просмотр контент-плана</h1>
          <p>{monthName} — {generatedPosts.length} публикаций, новых свободных слотов: {newCount}</p>
        </div>
        <div className="header-actions">
          <button
            className="btn btn-danger"
            onClick={handleReject}
            disabled={isApproving}
          >
            <XCircle size={16} />
            Отклонить
          </button>
          <button
            className="btn btn-primary btn-large"
            onClick={handleApprove}
            disabled={isApproving || newCount === 0}
          >
            <CheckCircle size={16} />
            {isApproving ? 'Сохранение...' : 'Одобрить и добавить в календарь'}
          </button>
        </div>
      </header>

      <div className="review-summary card">
        <h3>Сводка плана</h3>
        <div className="summary-grid">
          <div className="summary-item">
            <strong>Всего постов:</strong> {generatedPosts.length}
          </div>
          <div className="summary-item">
            <strong>Платформы:</strong>{' '}
            {Array.from(new Set(generatedPosts.map(p => p.platform))).join(', ')}
          </div>
          <div className="summary-item">
            <strong>Форматы:</strong>{' '}
            {Array.from(new Set(generatedPosts.map(p => p.format))).length} различных
          </div>
          <div className="summary-item">
            <strong>Период:</strong>{' '}
            {displayDate(generatedPosts[0].date)} -{' '}
            {displayDate(generatedPosts[generatedPosts.length - 1].date)}
          </div>
        </div>
      </div>

      <div className="card">
        <h3>Список публикаций</h3>
        <div className="review-table-wrapper">
          <table className="review-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Дата</th>
                <th>Время</th>
                <th>Платформа</th>
                <th>Формат</th>
                <th>Цель</th>
                <th>Тема</th>
                <th>Хэштеги</th>
                <th>Промпт</th>
                <th>Слот</th>
              </tr>
            </thead>
            <tbody>
              {generatedPosts.map((post, index) => (
                <tr key={post.id}>
                  <td>{index + 1}</td>
                  <td>{displayDate(post.date, { day: '2-digit', month: 'short' })}</td>
                  <td>{post.time}</td>
                  <td>
                    <PlatformBadge platform={post.platform}/>
                  </td>
                  <td className="format-cell">{post.format}</td>
                  <td>
                    <span
                      className="badge"
                      style={{ background: goalColors[post.goal], color: 'white' }}
                    >
                      {goalLabels[post.goal]}
                    </span>
                  </td>
                  <td className="topic-cell">{post.topic}</td>
                  <td className="hashtags-cell">
                    {post.hashtags.slice(0, 3).map((tag, i) => (
                      <span key={i} className="hashtag-mini">{tag}</span>
                    ))}
                    {post.hashtags.length > 3 && (
                      <span className="hashtag-more">+{post.hashtags.length - 3}</span>
                    )}
                  </td>
                  <td>
                    {post.promptForAI ? (
                      <span className="status-indicator status-ready">✓ Готов</span>
                    ) : (
                      <span className="status-indicator status-pending">Нет</span>
                    )}
                  </td>
                  <td>{data.posts.some(p=>p.date===post.date && p.time===post.time)?'Занят — пропустить':'Свободен'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="review-actions">
        <button className="btn btn-secondary" onClick={() => navigate('/generate')}>
          ← Вернуться к генератору
        </button>
        <button
          className="btn btn-primary btn-large"
          onClick={handleApprove}
          disabled={isApproving || newCount === 0}
        >
          <Calendar size={20} />
          {isApproving ? 'Добавление в календарь...' : `Добавить ${newCount} постов в календарь`}
        </button>
      </div>
    </div>
  );
};

export default ContentPlanReview;
