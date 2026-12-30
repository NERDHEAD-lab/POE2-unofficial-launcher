import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
} from "react";

import { SettingActionsContext } from "../../settings/game-tools";
import {
  SettingsCategory,
  SettingItem,
  SettingValue,
  SettingRadio,
  SettingSelect,
  SettingNumber,
  SettingSlider,
  SettingButton,
  SettingCheck,
  SettingSwitch,
  DescriptionBlock,
  DescriptionVariant,
  SettingChangeContext,
} from "../../settings/types";
import { logger } from "../../utils/logger";
import { BoardTooltip } from "../news/BoardTooltip";
import ConfirmModal, { ConfirmModalProps } from "../ui/ConfirmModal";
import { ButtonItem } from "./items/SettingButton";
import { CheckItem } from "./items/SettingCheck";
import { NumberItem } from "./items/SettingNumber";
import { RadioItem } from "./items/SettingRadio";
import { SelectItem } from "./items/SettingSelect";
import { SliderItem } from "./items/SettingSlider";
import { SwitchItem } from "./items/SettingSwitch";
import { TextItem } from "./items/SettingText";
import { useScrollToSetting } from "./useScrollToSetting";
import "../../settings/Settings.css";

interface Props {
  category: SettingsCategory;
  onClose: () => void;
  onShowToast: (
    msg: string,
    variant?: "success" | "white" | "error" | "warning",
  ) => void;
  restartRequired?: boolean;
  onRestartSaving?: (saving: boolean) => void;
  onRestartRequired: (
    id: string,
    previous: SettingValue,
    next: SettingValue,
  ) => void;
  highlightSettingId?: string;
  highlightSectionId?: string;
}

function SectionTitle({
  title,
  highlighted,
}: {
  title: string;
  highlighted: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollToSetting(ref, highlighted);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={"section-title" + (highlighted ? " highlighted" : "")}
    >
      {title}
    </div>
  );
}

// Individual Item Renderer to manage its own initialization and dynamic state
const SettingItemRenderer: React.FC<{
  item: SettingItem;
  initialValue: SettingValue | undefined;
  config: Record<string, SettingValue>; // Pass config for dependsOn check
  onRestartRequired: Props["onRestartRequired"];
  onRestartSaving: Props["onRestartSaving"];
  onShowToast: (
    msg: string,
    variant?: "success" | "white" | "error" | "warning",
  ) => void;
  onValueChange: (id: string, value: SettingValue) => void; // Real-time state local sync
  onShowConfirm?: (props: ConfirmModalProps) => void;
  onHideConfirm?: () => void;
  isHighlighted?: boolean;
}> = ({
  item,
  initialValue,
  config,
  onRestartRequired,
  onRestartSaving,
  onShowToast,
  onValueChange,
  onShowConfirm,
  onHideConfirm,
  isHighlighted,
}) => {
  const [val, setVal] = useState<SettingValue | undefined>(initialValue);
  // Dynamic Label State
  const [label, setLabel] = useState<string>(item.label);

  // Description Blocks State
  // Initialize description blocks from prop lazily to avoid effect on mount
  const [descriptionBlocks, setDescriptionBlocks] = useState<
    DescriptionBlock[]
  >(() => {
    return item.description
      ? [{ text: item.description, variant: "default" }]
      : [];
  });

  const itemRef = useRef<HTMLDivElement>(null);

  // Reset description blocks when item.description prop changes.
  // Inline render-phase update avoids an effect that would trigger a cascading render.
  const [prevDescription, setPrevDescription] = useState<string | undefined>(
    item.description,
  );
  if (item.description !== prevDescription) {
    setPrevDescription(item.description);
    setDescriptionBlocks(
      item.description ? [{ text: item.description, variant: "default" }] : [],
    );
  }

  const [disabled, setDisabled] = useState<boolean>(!!item.disabled);
  const [isVisible, setIsVisible] = useState<boolean>(true);

  // Tooltip State
  // Expanded State for TextItem
  const [isExpanded, setIsExpanded] = useState(false);
  // Dynamic Button Properties
  const [buttonText, setButtonText] = useState<string>(
    (item as SettingButton).buttonText || "",
  );
  const [variant, setVariant] = useState<"default" | "primary" | "danger">(
    (item as SettingButton).variant || "default",
  );
  const [options, setOptions] = useState<{ label: string; value: string }[]>(
    item.type === "radio" || item.type === "select" ? item.options : [],
  );

  const buttonTextRef = useRef(buttonText);
  const variantRef = useRef(variant);
  useLayoutEffect(() => {
    buttonTextRef.current = buttonText;
    variantRef.current = variant;
  });

  // Track if onInit has taken control to avoid store-override race conditions
  const [authorityClaimed, setAuthorityClaimed] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);

  // Sync with prop updates (e.g. from global config change)
  const [prevInitialValue, setPrevInitialValue] = useState(initialValue);
  if (initialValue !== prevInitialValue) {
    setPrevInitialValue(initialValue);
    // Only override if onInit hasn't claimed authority yet.
    // This prevents the store-load from crushing the real-time system status.
    if (!authorityClaimed) {
      setVal(initialValue);
    }
  }

  // Reactive dependencies for refreshOn
  // We use stringify to create a stable dependency based on the values of the items we're watching
  const refreshOnValues = JSON.stringify(
    item.refreshOn?.map((id) => config[id]) || [],
  );

  // Reset dynamic description blocks before onInit re-runs, so addDescription calls
  // start from the static baseline rather than accumulating across re-inits.
  // Done in render phase (not in effect) to avoid cascading renders.
  const [prevOnInitKey, setPrevOnInitKey] = useState<string | null>(null);
  const onInitKey = item.onInit ? refreshOnValues : null;
  if (item.onInit && onInitKey !== prevOnInitKey) {
    setPrevOnInitKey(onInitKey);
    setDescriptionBlocks(
      item.description ? [{ text: item.description, variant: "default" }] : [],
    );
  }

  // Helper to add description
  const addDescription = useCallback(
    (text: string, variant: DescriptionVariant = "default") => {
      setDescriptionBlocks((prev) => [...prev, { text, variant }]);
    },
    [],
  );

  const resetDescription = useCallback(() => {
    // [Bug Fix] Reset should revert to the static description if it exists,
    // rather than wiping everything to an empty array.
    setDescriptionBlocks(
      item.description ? [{ text: item.description, variant: "default" }] : [],
    );
  }, [item.description]);

  // onInit Implementation - Uses Context to allow items to update themselves
  useEffect(() => {
    let mounted = true;
    let cleanup: (() => void) | void;

    if (item.onInit) {
      logger.log(`[Settings] Running onInit for ${item.id}`);

      // NOTE: description blocks are pre-reset in render phase via prevOnInitKey
      // comparison above. Calling resetDescription() here would trigger a cascading
      // render (react-hooks/set-state-in-effect).

      const initResult = item.onInit({
        setValue: (newValue) => {
          if (mounted) {
            logger.log(`[Settings] onInit ${item.id} -> ${newValue}`);
            setVal(newValue);
            setAuthorityClaimed(true);
            onValueChange(item.id, newValue); // Sync with parent config for dependencies
          }
        },
        addDescription: (text, variant) => {
          if (mounted) addDescription(text, variant);
        },
        resetDescription: () => {
          if (mounted) resetDescription();
        },
        setDisabled: (newDisabled) => {
          if (mounted) setDisabled(newDisabled);
        },
        setVisible: (newVisible) => {
          if (mounted) setIsVisible(newVisible);
        },
        setLabel: (newLabel) => {
          if (mounted) setLabel(newLabel);
        },
        setButtonText: (newText) => {
          if (mounted) setButtonText(newText);
        },
        setVariant: (newVariant) => {
          if (mounted) setVariant(newVariant);
        },
        setOptions: (newOptions) => {
          if (mounted) setOptions(newOptions);
        },
        getButtonText: () => buttonTextRef.current,
        getVariant: () => variantRef.current,
        showToast: onShowToast,
      });

      if (initResult instanceof Promise) {
        initResult
          .then((resolved) => {
            cleanup = resolved;
          })
          .catch((err: unknown) => {
            logger.error(`[Settings] Failed to init setting ${item.id}:`, err);
          });
      } else {
        cleanup = initResult;
      }
    }

    return () => {
      mounted = false;
      if (typeof cleanup === "function") {
        cleanup();
      }
    };
    // Include refreshOnValues to re-trigger onInit when dependencies change
  }, [
    item,
    onValueChange,
    addDescription,
    resetDescription,
    onShowToast,
    refreshOnValues,
  ]);

  useScrollToSetting(itemRef, isHighlighted);

  const isDependentVisible = (() => {
    if (!item.dependsOn) return true;
    if (typeof item.dependsOn === "string") {
      return config[item.dependsOn] === true;
    }
    const { key, value } = item.dependsOn;
    return config[key] === value;
  })();
  const isFinalVisible = isVisible && isDependentVisible;

  const handleChange = async (newValue: SettingValue) => {
    if (isProcessing) return; // Prevent double trigger
    if (newValue === val) return; // Optimization: Skip if value hasn't changed

    const previousValue = val;
    setVal(newValue); // Optimistic update
    onValueChange(item.id, newValue); // Sync locally immediately for dependsOn items

    // Persist to Store
    const isStoreBacked =
      !("defaultValue" in item) || item.defaultValue === undefined;

    if (isStoreBacked && window.electronAPI) {
      if (item.requiresRestart) {
        setIsProcessing(true);
        onRestartSaving?.(true);
      }
      try {
        await window.electronAPI.setConfig(item.id, newValue);
      } catch {
        // An optimistic toggle must not claim an unsaved preference is active.
        const stored = await window.electronAPI
          .getConfig(item.id)
          .catch(() => previousValue);
        const restored =
          typeof stored === "boolean" ||
          typeof stored === "number" ||
          typeof stored === "string"
            ? stored
            : previousValue;
        setVal(restored);
        if (restored !== undefined) onValueChange(item.id, restored);
        onShowToast("설정을 저장하지 못했습니다. 다시 시도해 주세요.", "error");
        return;
      } finally {
        if (item.requiresRestart) {
          setIsProcessing(false);
          onRestartSaving?.(false);
        }
      }
    }

    if (item.requiresRestart && previousValue !== undefined) {
      onRestartRequired(item.id, previousValue, newValue);
    }

    // Create full context for listeners
    const fullContext: SettingChangeContext = {
      showToast: onShowToast,
      addDescription,
      resetDescription,
      setLabel,
      setDisabled,
      setVisible: setIsVisible,
      showConfirm: (options) => {
        onShowConfirm?.({
          ...options,
          isOpen: true,
          timeoutSeconds: options.timeoutSeconds,
          onCancel: () => {
            options.onCancel?.();
            onHideConfirm?.();
          },
          onConfirm: () => {
            options.onConfirm();
            onHideConfirm?.();
          },
        });
      },
      // Note: setValue works for THIS item. To update others, use electronAPI directly in listener.
      setValue: (v) => {
        handleChange(v);
      },
      setButtonText: (v) => setButtonText(v),
      setVariant: (v) => setVariant(v),
      setOptions: (v) => setOptions(v),
      getButtonText: () => buttonText,
      getVariant: () => variant,
    };

    if ("onChangeListener" in item && item.onChangeListener) {
      try {
        setIsProcessing(true);
        // @ts-expect-error - listener signature is generic but compatible with SettingChangeContext
        const result = await item.onChangeListener(newValue, fullContext);

        // [Improvement] If listener returns explicit false, revert the change
        if (result === false) {
          setVal(previousValue);
          if (previousValue !== undefined) {
            onValueChange(item.id, previousValue);
            if (isStoreBacked && window.electronAPI) {
              await window.electronAPI.setConfig(item.id, previousValue);
            }
          }
        }
      } finally {
        setIsProcessing(false);
      }
    }
  };

  const actions = React.useContext(SettingActionsContext);
  const actionId = item.type === "button" ? item.actionId : undefined;
  const action = actionId ? actions[actionId] : undefined;

  const handleActionClick = async (opener: HTMLButtonElement) => {
    if (isProcessing) return;

    if (actionId) {
      if (!action || action.disabled) return;
      try {
        const result = action.run(opener);
        if (result) {
          setIsProcessing(true);
          await result;
        }
      } catch (error) {
        logger.error("설정 도구 열기 실패", error);
        onShowToast("도구를 열 수 없습니다. 다시 시도해 주세요.", "error");
      } finally {
        setIsProcessing(false);
      }
      return;
    }

    // Create full context (same as above, could be memoized)
    const fullContext: SettingChangeContext = {
      showToast: onShowToast,
      addDescription,
      resetDescription,
      setLabel,
      setDisabled,
      setVisible: setIsVisible,
      showConfirm: (options) => {
        onShowConfirm?.({
          ...options,
          isOpen: true,
          timeoutSeconds: options.timeoutSeconds,
          onCancel: () => {
            options.onCancel?.();
            onHideConfirm?.();
          },
          onConfirm: () => {
            options.onConfirm();
            onHideConfirm?.();
          },
        });
      },
      setValue: (v) => handleChange(v),
      setButtonText: (v) => setButtonText(v),
      setVariant: (v) => setVariant(v),
      setOptions: (v) => setOptions(v),
      getButtonText: () => buttonText,
      getVariant: () => variant,
    };

    // Priority 1: Generic listener (onClickListener)
    if ("onClickListener" in item && item.onClickListener) {
      try {
        setIsProcessing(true);
        await item.onClickListener(fullContext);
      } finally {
        setIsProcessing(false);
      }
    }
    // Priority 2: Standard onChangeListener (for legacy support if needed)
    else if ("onChangeListener" in item && item.onChangeListener) {
      try {
        setIsProcessing(true);
        // @ts-expect-error - listener signature uses full context now
        await item.onChangeListener(true, fullContext);
      } finally {
        setIsProcessing(false);
      }
    }
  };

  const currentVal = val;
  const isDisabled =
    disabled ||
    (item.requiresRestart && val === undefined) ||
    isProcessing ||
    (!!actionId && (!action || action.disabled === true));

  // Render Control based on type
  const renderControl = () => {
    const stringVal = String(currentVal ?? "");
    const numVal = Number(currentVal ?? 0);

    switch (item.type) {
      case "check":
        return (
          <CheckItem
            item={
              {
                ...item,
                disabled: isDisabled,
              } as SettingCheck
            }
            value={!!val}
            onChange={(id, v) => handleChange(v)}
          />
        );
      case "switch":
        return (
          <SwitchItem
            item={
              {
                ...item,
                disabled: isDisabled,
              } as SettingSwitch
            }
            value={!!val}
            onChange={(id, v) => handleChange(v)}
          />
        );
      case "radio": {
        const i = item as SettingRadio;
        return (
          <RadioItem
            item={{ ...i, disabled: isDisabled }}
            value={stringVal}
            onChange={(_, v) => handleChange(v)}
          />
        );
      }
      case "select": {
        const i = item as SettingSelect;
        return (
          <SelectItem
            item={{ ...i, disabled: isDisabled, options }}
            value={stringVal}
            onChange={(_, v) => handleChange(v)}
          />
        );
      }
      case "number": {
        const i = item as SettingNumber;
        return (
          <NumberItem
            item={{ ...i, disabled: isDisabled }}
            value={numVal}
            onChange={(_, v) => handleChange(v)}
          />
        );
      }
      case "slider": {
        const i = item as SettingSlider;
        return (
          <SliderItem
            item={{ ...i, disabled: isDisabled }}
            value={numVal}
            onChange={(_, v) => handleChange(v)}
          />
        );
      }
      case "button": {
        const i = item as SettingButton;
        return (
          <ButtonItem
            item={{
              ...i,
              disabled: isDisabled,
              buttonText: buttonText,
              variant: variant,
            }}
            onClick={handleActionClick}
          />
        );
      }
      case "text":
        return (
          <TextItem
            item={item}
            value={stringVal}
            isExpanded={isExpanded}
            onToggleExpand={setIsExpanded}
          />
        );
      default:
        return null;
    }
  };

  if (isHighlighted && !isFinalVisible) {
    return (
      <div ref={itemRef} tabIndex={-1} className="setting-item highlighted">
        <div className="setting-info">
          <div className="setting-label">
            <div className="label-wrapper">{label}</div>
          </div>
          <div className="setting-description-block">
            현재 설정에서는 이 항목을 사용할 수 없습니다.
          </div>
        </div>
      </div>
    );
  }
  const isText = item.type === "text";
  const getSVal = (v: SettingValue | undefined) => String(v ?? "");
  const isExpandable = isText && getSVal(currentVal).length > 50;

  return (
    <div
      ref={itemRef}
      tabIndex={isHighlighted ? -1 : undefined}
      className={`setting-item type-${item.type} ${
        isExpanded ? "is-expanded" : ""
      } ${isExpandable ? "is-clickable" : ""} ${isDisabled ? "is-disabled" : ""} ${
        !isFinalVisible ? "is-hidden" : ""
      } ${item.dependsOn ? "is-dependent" : ""} ${
        descriptionBlocks.length > 0 ? "has-description" : "no-description"
      } ${isHighlighted ? "highlighted" : ""}`}
      onClick={() => {
        if (isExpandable) setIsExpanded(!isExpanded);
      }}
      style={{ cursor: isExpandable ? "pointer" : "default" }}
    >
      <div className="setting-header-group">
        {item.icon && (
          <div className="setting-icon">
            <span className="material-symbols-outlined">{item.icon}</span>
          </div>
        )}
        <div className="setting-info">
          <div className="setting-label">
            <div className="label-wrapper">
              {action?.label ?? label}
              {item.infoImage && (
                <BoardTooltip
                  className="setting-image-help"
                  placement="right"
                  trigger={(id) => (
                    <span
                      role="img"
                      tabIndex={0}
                      className="info-icon-trigger"
                      aria-label={`${label} 예시 보기`}
                      aria-describedby={id}
                    >
                      <span
                        className="material-symbols-outlined"
                        aria-hidden="true"
                      >
                        info
                      </span>
                    </span>
                  )}
                >
                  <img src={item.infoImage} alt={`${label} 예시`} />
                </BoardTooltip>
              )}
            </div>
            {item.type === "number" &&
              item.min !== undefined &&
              item.max !== undefined && (
                <span className="limit-label">
                  ({item.min} ~ {item.max})
                </span>
              )}
          </div>

          {/* Dynamic Description Rendering (Semantic Blocks) */}
          {descriptionBlocks.length > 0 && (
            <div className="setting-description-container">
              {descriptionBlocks.map((block, index) => (
                <div
                  key={index}
                  className={`setting-description-block variant-${block.variant}`}
                  style={{ whiteSpace: "pre-wrap" }}
                >
                  {block.variant === "info" && (
                    <span className="description-icon material-symbols-outlined">
                      info
                    </span>
                  )}
                  {block.variant === "warning" && (
                    <span className="description-icon material-symbols-outlined">
                      warning
                    </span>
                  )}
                  {block.variant === "error" && (
                    <span className="description-icon material-symbols-outlined">
                      report
                    </span>
                  )}
                  <span>{block.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {renderControl()}
    </div>
  );
};

export const SettingsContent: React.FC<Props> = ({
  category,
  onClose,
  onShowToast,
  restartRequired,
  onRestartRequired,
  onRestartSaving,
  highlightSettingId,
  highlightSectionId,
}) => {
  // Global Config Sync State
  const [config, setConfig] = useState<Record<string, SettingValue>>({});
  const [animationsEnabled, setAnimationsEnabled] = useState(false);

  // Load Config and Sync with Main Process
  useEffect(() => {
    const loadConfig = async () => {
      if (!window.electronAPI) {
        return;
      }
      const newValues: Record<string, SettingValue> = {};

      for (const section of category.sections) {
        for (const item of section.items) {
          if (item.type === "button" && item.defaultValue !== undefined)
            continue;
          const saved = await window.electronAPI.getConfig(item.id);
          if (saved !== undefined) newValues[item.id] = saved as SettingValue;
        }
      }
      setConfig((prev) => ({ ...prev, ...newValues }));

      // Enable animations after a short delay to allow onInit layout shifts to settle silently
      setTimeout(() => {
        setAnimationsEnabled(true);
      }, 300);
    };

    // Start loading
    loadConfig();

    if (window.electronAPI) {
      const removeListener = window.electronAPI.onConfigChange((key, value) => {
        setConfig((prev) => ({ ...prev, [key]: value as SettingValue }));
      });
      return () => removeListener();
    }
  }, [category]);

  const [confirmProps, setConfirmProps] = useState<ConfirmModalProps | null>(
    null,
  );

  // Dependency-aware sorting logic for SettingItems
  const sortSettingItemsByDependency = (items: SettingItem[]) => {
    const sorted: SettingItem[] = [];
    const visited = new Set<string>();

    const visit = (item: SettingItem) => {
      if (visited.has(item.id)) return;
      visited.add(item.id);
      sorted.push(item);

      // Find and recursively visit children
      const children = items.filter((m) => m.dependsOn === item.id);
      children.forEach(visit);
    };

    // 1. Process items without dependencies (roots)
    const roots = items.filter((m) => !m.dependsOn);
    roots.forEach(visit);

    // 2. Process any remaining items (security catch-all)
    items.forEach((item) => {
      if (!visited.has(item.id)) visit(item);
    });

    return sorted;
  };

  const handleUpdateConfig = useCallback((id: string, value: SettingValue) => {
    setConfig((prev) => ({ ...prev, [id]: value }));
  }, []);

  return (
    <div
      className={`settings-content ${animationsEnabled ? "animations-enabled" : ""}`}
      style={{ position: "relative" }}
    >
      <div className="content-actions-bar">
        <button className="settings-close-btn-inline" onClick={onClose}>
          <span className="material-symbols-outlined">close</span>
        </button>
      </div>

      <div className="content-body">
        {category.sections.map((section) => (
          <div key={section.id} className="settings-section">
            {section.title && (
              <SectionTitle
                title={section.title}
                highlighted={section.id === highlightSectionId}
              />
            )}

            {sortSettingItemsByDependency(section.items as SettingItem[]).map(
              (item) => {
                // Resolve value for prop (falls back to default if not in config yet)
                const defaultVal =
                  "defaultValue" in item
                    ? item.defaultValue
                    : "value" in item
                      ? item.value
                      : undefined;
                const currentValue = config[item.id] ?? defaultVal;

                return (
                  <SettingItemRenderer
                    key={item.id}
                    item={item}
                    config={config}
                    initialValue={currentValue}
                    onRestartRequired={onRestartRequired}
                    onRestartSaving={onRestartSaving}
                    onShowToast={onShowToast}
                    onValueChange={handleUpdateConfig}
                    onShowConfirm={(props) => setConfirmProps(props)}
                    onHideConfirm={() => setConfirmProps(null)}
                    isHighlighted={item.id === highlightSettingId}
                  />
                );
              },
            )}
            {section.extra && (
              <section.extra.component
                onShowToast={onShowToast}
                isHighlighted={section.extra.id === highlightSettingId}
              />
            )}
          </div>
        ))}
      </div>

      {restartRequired && (
        <div className="restart-notice-wrapper">
          <div className="restart-notice">
            <span className="material-symbols-outlined">info</span>
            <span>런처를 다시 시작하면 변경 사항이 적용됩니다.</span>
          </div>
        </div>
      )}

      {confirmProps && <ConfirmModal {...confirmProps} />}
    </div>
  );
};

export default SettingsContent;
