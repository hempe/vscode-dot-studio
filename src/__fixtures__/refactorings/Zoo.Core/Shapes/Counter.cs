namespace Zoo.Shapes;

public abstract class Counter
{
    private int _count;

    public abstract void Add();

    public int Count() => _count;
}
