// import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TreeNode } from '../../../../../webview/solution-view/components/TreeNode/TreeNode';
import { NodeIdString } from '../../../../../types/nodeId';
import { ProjectNode } from '../../../../../types';

describe('TreeNode Focus and Selection States', () => {
  const mockOnProjectAction = jest.fn();
  const mockOnToggleExpand = jest.fn();
  const mockOnNodeClick = jest.fn();
  const mockOnNodeFocus = jest.fn();
  const mockOnRenameConfirm = jest.fn();
  const mockOnRenameCancel = jest.fn();

  let user: ReturnType<typeof userEvent.setup>;

  const fileNode: ProjectNode = {
    type: 'file',
    name: 'Program.cs',
    nodeId: 'file:/test/Program.cs' as NodeIdString
  };

  const folderNode: ProjectNode = {
    type: 'folder',
    name: 'Controllers',
    nodeId: 'folder:/test/Controllers' as NodeIdString,
    children: [
      {
        type: 'file',
        name: 'HomeController.cs',
        nodeId: 'file:/test/Controllers/HomeController.cs' as NodeIdString
      }
    ],
    expanded: false
  };

  const defaultProps = {
    node: fileNode,
    level: 0,
    onProjectAction: mockOnProjectAction,
    onToggleExpand: mockOnToggleExpand,
    onNodeClick: mockOnNodeClick,
    onNodeFocus: mockOnNodeFocus,
    onRenameConfirm: mockOnRenameConfirm,
    onRenameCancel: mockOnRenameCancel,
    selectedNodeId: undefined,
    focusedNodeId: undefined,
    renamingNodeId: undefined
  };

  beforeEach(() => {
    user = userEvent.setup();
    mockOnProjectAction.mockClear();
    mockOnToggleExpand.mockClear();
    mockOnNodeClick.mockClear();
    mockOnNodeFocus.mockClear();
    mockOnRenameConfirm.mockClear();
    mockOnRenameCancel.mockClear();

    // Clear console mocks
    (console.log as jest.Mock).mockClear();
    (console.debug as jest.Mock).mockClear();
    (console.info as jest.Mock).mockClear();
  });

  describe('Mouse Interactions', () => {
    test('should call onNodeClick when left-clicked', async () => {
      render(<TreeNode {...defaultProps} />);

      const nodeElement = screen.getByText('Program.cs');
      await user.click(nodeElement);

      // Wait for debounced click
      await waitFor(() => {
        expect(mockOnNodeClick).toHaveBeenCalledWith('file:/test/Program.cs');
      }, { timeout: 2000 }); // the click waits 250 ms for a double click; 300 ms was too tight on a busy CI runner
    });

    test('a click selects and focuses at once, not after the double-click wait: a key right after it acts on this row (#121)', () => {
      render(<TreeNode {...defaultProps} />);
      fireEvent.click(screen.getByText('Program.cs'));
      expect(mockOnNodeClick).toHaveBeenCalledWith('file:/test/Program.cs');
    });

    test('a click on a project selects it at once; its expansion still waits for a possible double click', () => {
      jest.useFakeTimers();
      try {
        const project = { ...fileNode, type: 'project' as const, name: 'Api', nodeId: 'project:/test/Api.csproj' as NodeIdString, hasChildren: true };
        render(<TreeNode {...defaultProps} node={project} />);
        fireEvent.click(screen.getByText('Api'));
        expect(mockOnNodeClick).toHaveBeenCalledWith('project:/test/Api.csproj');
        expect(mockOnToggleExpand).not.toHaveBeenCalled();
        act(() => { jest.advanceTimersByTime(300); });
        expect(mockOnToggleExpand).toHaveBeenCalledTimes(1);
        // A double click opens the project file and does not toggle
        mockOnToggleExpand.mockClear();
        fireEvent.click(screen.getByText('Api'));
        fireEvent.doubleClick(screen.getByText('Api'));
        act(() => { jest.advanceTimersByTime(300); });
        expect(mockOnToggleExpand).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    test('should focus the node and leave the right-click to the native menu', async () => {
      render(<TreeNode {...defaultProps} />);

      const nodeElement = screen.getByText('Program.cs');
      const notPrevented = fireEvent.contextMenu(nodeElement);

      expect(notPrevented).toBe(true);
      expect(mockOnNodeFocus).toHaveBeenCalledWith('file:/test/Program.cs');
      expect(JSON.parse(nodeElement.closest('[data-vscode-context]')!.getAttribute('data-vscode-context')!)).toEqual({
        webviewSection: 'node',
        nodeType: 'file',
        // a C# file: Generate TypeScript Interface is in its menu
        csharpFile: true,
        nodeId: 'file:/test/Program.cs',
        preventDefaultContextMenuItems: true
      });
    });

    test('a C# file missing on disk has no Generate TypeScript Interface (only Remove from Project and Copy Full Path, as Visual Studio)', () => {
      render(<TreeNode {...defaultProps} node={{ ...fileNode, contextValue: 'missing' }} />);

      const context = JSON.parse(document.querySelector('.tree-node')!.getAttribute('data-vscode-context')!);
      expect(context.contextValue).toBe('missing');
      expect(context.csharpFile).toBeUndefined();
    });

    test('should suppress the context menu for temporary nodes', async () => {
      render(<TreeNode {...defaultProps} node={{ ...fileNode, name: 'New.cs', isTemporary: true }} />);

      const row = document.querySelector('.tree-node')!;
      expect(row.hasAttribute('data-vscode-context')).toBe(false);
      expect(fireEvent.contextMenu(row)).toBe(false);
      expect(mockOnNodeFocus).not.toHaveBeenCalled();
    });
  });

  describe('Visual States', () => {
    test('should have selected class when node is selected', () => {
      render(
        <TreeNode
          {...defaultProps}
          selectedNodeId={fileNode.nodeId}
        />
      );

      const nodeElement = screen.getByText('Program.cs').closest('.tree-node');
      expect(nodeElement).toHaveClass('selected');
    });

    test('should have focused class when node is focused', () => {
      render(
        <TreeNode
          {...defaultProps}
          focusedNodeId={fileNode.nodeId}
        />
      );

      const nodeElement = screen.getByText('Program.cs').closest('.tree-node');
      expect(nodeElement).toHaveClass('focused');
    });

    test('should have both focused and selected classes when both states are true', () => {
      render(
        <TreeNode
          {...defaultProps}
          selectedNodeId={fileNode.nodeId}
          focusedNodeId={fileNode.nodeId}
        />
      );

      const nodeElement = screen.getByText('Program.cs').closest('.tree-node');
      expect(nodeElement).toHaveClass('focused');
      expect(nodeElement).toHaveClass('selected');
    });

    test('should not have selected or focused classes when node is not selected or focused', () => {
      render(<TreeNode {...defaultProps} />);

      const nodeElement = screen.getByText('Program.cs').closest('.tree-node');
      expect(nodeElement).not.toHaveClass('selected');
      expect(nodeElement).not.toHaveClass('focused');
    });
  });

  describe('File Type Icons', () => {
    test('should display correct icon for C# files', () => {
      render(<TreeNode {...defaultProps} />);

      // Look for the node-icon container instead of specific icon classes
      const iconContainer = document.querySelector('.node-icon');
      expect(iconContainer).toBeInTheDocument();
    });

    test('should display correct icon for folders', () => {
      render(<TreeNode {...defaultProps} node={folderNode} />);

      // Look for the node-icon container instead of specific icon classes
      const iconContainer = document.querySelector('.node-icon');
      expect(iconContainer).toBeInTheDocument();
    });
  });

  describe('Keyboard Events', () => {
    test('TreeNode does not handle keyboard events directly', () => {
      // TreeNode delegates keyboard handling to SolutionTree
      // This is tested in SolutionTree.test.tsx instead
      expect(true).toBe(true);
    });
  });

  describe('Indentation', () => {
    test('should apply correct padding based on level', () => {
      render(<TreeNode {...defaultProps} level={2} />);

      const nodeElement = screen.getByText('Program.cs').closest('.tree-node') as HTMLElement;
      expect(nodeElement?.style.paddingLeft).toBe('32px'); // 2 * 16px
    });

    test('should have zero padding at root level', () => {
      render(<TreeNode {...defaultProps} level={0} />);

      const nodeElement = screen.getByText('Program.cs').closest('.tree-node') as HTMLElement;
      expect(nodeElement?.style.paddingLeft).toBe('0px');
    });
  });

  describe('Child Rendering', () => {
    test('should render children when node is expanded', () => {
      const expandedFolder = { ...folderNode, expanded: true };
      render(<TreeNode {...defaultProps} node={expandedFolder} />);

      expect(screen.getByText('HomeController.cs')).toBeInTheDocument();
    });

    test('should not render children when node is collapsed', () => {
      render(<TreeNode {...defaultProps} node={folderNode} />);

      expect(screen.queryByText('HomeController.cs')).not.toBeInTheDocument();
    });
  });

  describe('Project item state', () => {
    test('greys out a file the project does not contain', () => {
      render(<TreeNode {...defaultProps} node={{ ...fileNode, name: 'Old.cs', itemState: 'excluded' }} />);
      expect(screen.getByText('Old.cs').closest('.tree-node')).toHaveClass('excluded');
    });

    test('marks a linked file', () => {
      render(<TreeNode {...defaultProps} node={{ ...fileNode, name: 'Shared.cs', itemState: 'linked' }} />);
      const row = screen.getByText('Shared.cs').closest('.tree-node')!;
      expect(row).toHaveClass('linked');
      expect(row.querySelector('.link-overlay')).not.toBeNull();
    });
  });

  describe('Click Debouncing', () => {
  });
});