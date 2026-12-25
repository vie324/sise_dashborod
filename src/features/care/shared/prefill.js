import { useEffect, useRef, useState } from 'react';
import { currentAccess } from '../../../lib/access.js';

// お客様名の引き継ぎ（カウンセリングで選んだお客様 → 姿勢分析・施術レポート）。
// 旧画面の「来店フロー」と同じ sessionStorage のキーを使う。
const CUSTOMER_KEY = 'sise_flow_customer_name';
const CUSTOMER_EVENT = 'sise:care-customer';

export function initialCustomerName() {
  try {
    return sessionStorage.getItem(CUSTOMER_KEY) || '';
  } catch (_) {
    return '';
  }
}

/** 他の施術ツールにお客様名を渡す */
export function shareCustomerName(name) {
  const n = String(name || '').trim();
  try { sessionStorage.setItem(CUSTOMER_KEY, n); } catch (_) { /* noop */ }
  window.dispatchEvent(new CustomEvent(CUSTOMER_EVENT, { detail: n }));
}

/**
 * 他のツールでお客様が選ばれたら名前の欄に入れる。
 * 手で入力した名前は上書きしない（空欄か、前に引き継いだ名前のままの時だけ差し替える）。
 */
export function useSharedCustomerName(setValue) {
  const lastShared = useRef(initialCustomerName());
  useEffect(() => {
    const on = (e) => {
      const name = String((e && e.detail) || '');
      const previous = lastShared.current;
      lastShared.current = name;
      setValue((prev) => (!prev || prev === previous ? name : prev));
    };
    window.addEventListener(CUSTOMER_EVENT, on);
    return () => window.removeEventListener(CUSTOMER_EVENT, on);
  }, [setValue]);
}

/**
 * 写真・入力を残したまま、カウンセリングで別のお客様が選ばれたか → 前のお客様のお名前（残っていなければ ''）。
 * 前のお客様の写真を、別のお客様のレポートに入れてしまわないための案内に使う
 * @param {boolean} hasContent 写真・入力があるか
 */
export function useLeftover(hasContent) {
  const owner = useRef(''); // 中身がどのお客様のものか
  const content = useRef(hasContent);
  content.current = hasContent;
  const [left, setLeft] = useState('');
  useEffect(() => {
    owner.current = hasContent ? initialCustomerName() : '';
    if (!hasContent) setLeft('');
  }, [hasContent]);
  useEffect(() => {
    const on = (e) => {
      const name = String((e && e.detail) || '');
      if (!name || !content.current) return;
      if (!owner.current) owner.current = name; // お客様を選ぶ前に撮った写真は、このあと選んだお客様のもの
      setLeft(owner.current === name ? '' : owner.current);
    };
    window.addEventListener(CUSTOMER_EVENT, on);
    return () => window.removeEventListener(CUSTOMER_EVENT, on);
  }, []);
  return left;
}

// スタッフURLで開いている時は担当者名を最初から入れておく
export function initialStaffName() {
  return currentAccess && !currentAccess.invalid ? currentAccess.name || '' : '';
}
