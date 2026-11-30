import { useEffect, useRef, useState, type FC } from "react";
import { CheckIcon, DocumentDuplicateIcon } from "@heroicons/react/24/outline";
import { Button } from "@components/Shadcn/Button";
import type { IButtonProps } from "@components/Shadcn/Button/types";
import { useClipboard } from "@hooks/useClipboard";
import { cn } from "@/lib/utils";

export interface CopyIconButtonProps {
    value: string | (() => string);
    resetDelayMs?: number;
    title?: string;
    size?: IButtonProps["size"];
    variant?: IButtonProps["variant"];
    iconClassName?: string;
    className?: string;
    disabled?: boolean;
}

const CopyIconButton: FC<CopyIconButtonProps> = ({
    value,
    resetDelayMs = 1500,
    title = "Copy to clipboard",
    size = "icon-sm",
    variant = "ghost",
    iconClassName = "size-4",
    className,
    disabled,
}) => {
    const { copyToClipboard } = useClipboard();
    const [copied, setCopied] = useState(false);
    const resetTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => () => clearTimeout(resetTimeoutRef.current), []);

    const handleCopy = async () => {
        const text = typeof value === "function" ? value() : value;
        if (!text) return;
        const didCopy = await copyToClipboard(text);
        if (!didCopy) return;
        setCopied(true);
        clearTimeout(resetTimeoutRef.current);
        resetTimeoutRef.current = setTimeout(() => setCopied(false), resetDelayMs);
    };

    return (
        <Button
            type="button"
            variant={variant}
            size={size}
            disabled={disabled}
            onClick={() => void handleCopy()}
            title={title}
            aria-label={title}
            className={cn("shrink-0", className)}
        >
            {copied ? (
                <CheckIcon className={cn(iconClassName, "text-success-500")} />
            ) : (
                <DocumentDuplicateIcon className={iconClassName} />
            )}
        </Button>
    );
};

export default CopyIconButton;
